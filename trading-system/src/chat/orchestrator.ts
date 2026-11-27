import { randomUUID } from "node:crypto";
import { VERIFIED_VENUE } from "../domain/verified-venue.ts";
import { TradingError } from "../domain/errors.ts";
import { parseStrategy, strategyHash, type Strategy } from "../domain/strategy.ts";
import type { TradingSystem } from "../system.ts";
import { describeRules, parseTurn, volumeMeasurement, type PendingDraft } from "./fallback.ts";
import { phraseReply } from "./llm.ts";

export type Source = {
  id: string;
  label: string;
  observedAt: string | null;
  freshness: "fresh" | "stale" | "fixture" | "missing";
  detail: string;
};

export type ChatResponse = {
  sessionId: string;
  reply: string;
  parser: "fallback" | "llm-preface";
  mode: string;
  sources: Source[];
  warnings: string[];
  clarification: string | null;
  draft: { strategy: Strategy; hash: string; rules: string[] } | null;
  proposal: unknown;
};

const ANVIL_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

export async function handleChat(
  system: TradingSystem,
  input: { sessionId?: string; message: string; mode?: string; pairId?: string },
): Promise<ChatResponse> {
  const message = String(input.message ?? "").trim();
  if (!message) throw new TradingError("MESSAGE_REQUIRED", "Say what you want to research or watch");
  if (message.includes(ANVIL_KEY) || /PAIRFI_TS_LLM_API_KEY|BEGIN PRIVATE KEY/i.test(message)) {
    throw new TradingError("SECRET_REFUSED", "That message looks like a secret. It was not stored.");
  }
  const mode = input.mode === "swap" || input.mode === "copilot" || input.mode === "agents" ? input.mode : "agents";
  const now = system.engine.now();
  const session = input.sessionId ? system.store.getChatSession(input.sessionId) : null;
  const sessionId = session?.id ?? `chat_${randomUUID()}`;
  if (!session) {
    system.store.createChatSession({
      id: sessionId,
      mode,
      pairId: input.pairId?.toLowerCase() ?? null,
      draftJson: null,
      draftHash: null,
      pendingJson: null,
      createdAt: now,
      updatedAt: now,
    });
  }
  const current = system.store.getChatSession(sessionId);
  if (!current) throw new TradingError("SESSION_NOT_FOUND", "Chat session was not stored", 404);
  const markets = await system.engine.listMarkets();
  const choices = markets.map((market) => ({ pairId: market.pairId, symbol: market.symbol, quoteSymbol: market.quote.symbol }));
  const pairId = (input.pairId ?? current.pairId ?? choices[0]?.pairId ?? "").toLowerCase();
  const pending = current.pendingJson ? (JSON.parse(current.pendingJson) as PendingDraft) : null;
  const parsed = parseTurn(message, { pairId, markets: choices, pending });
  system.store.insertChatMessage({
    id: `msg_${randomUUID()}`,
    sessionId,
    role: "user",
    body: message,
    payloadJson: JSON.stringify({ mode, pairId }),
    createdAt: now,
  });

  let reply = "";
  let clarification: string | null = null;
  let draft: ChatResponse["draft"] = null;
  let proposal: unknown = null;
  const sources: Source[] = [];
  const selected = markets.find((market) => market.pairId === pairId) ?? markets[0];

  if (parsed.kind === "refused") {
    reply = parsed.reply;
  } else if (parsed.kind === "swap" || (mode === "swap" && parsed.kind !== "research" && parsed.kind !== "explain")) {
    reply = "Manual Swap uses your wallet on the Swap tab. I can explain the verified WETH/tUSDG route, and I cannot sign or submit it.";
    sources.push(venueSource());
  } else if (parsed.kind === "clarify") {
    clarification = parsed.question;
    reply = parsed.question;
    system.store.updateChatSession(sessionId, { pendingJson: parsed.pending ? JSON.stringify(parsed.pending) : null, pairId, mode, updatedAt: now });
  } else if (parsed.kind === "research") {
    const researched = parsed.pairId ? markets.find((market) => market.pairId === parsed.pairId) ?? selected : selected;
    const research = await researchMarkets(system, parsed.topic, researched);
    reply = research.reply;
    sources.push(...research.sources);
    system.store.updateChatSession(sessionId, { pendingJson: null, pairId, mode, updatedAt: now });
  } else if (parsed.kind === "explain") {
    const explanation = explainLatest(system, parsed.focus, pairId);
    reply = explanation.reply;
    sources.push(...explanation.sources);
  } else if (parsed.kind === "copilot") {
    if (mode === "swap") {
      reply = "Copilot is not available inside Manual Swap. Switch to Copilot. I will prepare an order and you still have to sign it.";
    } else {
      proposal = await system.engine.propose({ pairId: parsed.pairId, side: parsed.side, notionalUsd: parsed.notionalUsd, slippageBps: 50 });
      const view = proposal as { rationale?: string; quote?: { fixtureLabel?: string | null; expiresAt?: string; price?: string; expectedOut?: string; minOut?: string; fee?: string } };
      reply = [
        "Copilot prepared an order and did not submit it.",
        view.rationale ?? "",
        `Price ${view.quote?.price ?? "missing"}, expected output ${view.quote?.expectedOut ?? "missing"}, minimum ${view.quote?.minOut ?? "missing"}, fee ${view.quote?.fee ?? "missing"}.`,
        "Sign the intent yourself. An expired quote must be reviewed again.",
      ].join(" ");
      sources.push(marketSource(selected, system));
    }
    system.store.updateChatSession(sessionId, { pendingJson: null, pairId: parsed.kind === "copilot" ? parsed.pairId : pairId, mode, updatedAt: now });
  } else if (parsed.kind === "strategy") {
    const strategy = parseStrategy(parsed.strategy);
    const hash = strategyHash(strategy);
    const rules = describeRules(strategy, volumeMeasurement());
    draft = { strategy, hash, rules };
    reply = ["Here are the exact rules. Confirm them before I start.", ...rules].join("\n");
    if ((selected?.volumePrev15mUsd ?? "0") === "0") {
      reply += "\n15-minute volume evidence is missing, so this agent will not buy until both buckets are present.";
    }
    sources.push(marketSource(selected, system));
    system.store.updateChatSession(sessionId, {
      pendingJson: null,
      pairId,
      mode,
      draftJson: JSON.stringify(strategy),
      draftHash: hash,
      updatedAt: now,
    });
  }

  const preface = await phraseReply(JSON.stringify({ reply, warnings: parsed.warnings, sources }));
  const parser = preface ? "llm-preface" : "fallback";
  if (preface && parsed.kind !== "strategy") reply = `${preface}\n${reply}`;
  if (preface && parsed.kind === "strategy") reply = `${preface}\n${reply}`;
  const safeReply = reply.replaceAll(ANVIL_KEY, "[redacted]");
  system.store.insertChatMessage({
    id: `msg_${randomUUID()}`,
    sessionId,
    role: "assistant",
    body: safeReply,
    payloadJson: JSON.stringify({ parser, sources, draftHash: draft?.hash ?? null, warnings: parsed.kind === "refused" ? [] : parsed.warnings }),
    createdAt: system.engine.now(),
  });
  return {
    sessionId,
    reply: safeReply,
    parser,
    mode,
    sources,
    warnings: parsed.kind === "refused" ? [] : parsed.warnings,
    clarification,
    draft,
    proposal,
  };
}

export function updateDraft(system: TradingSystem, input: { sessionId: string; strategy: unknown }): { hash: string; rules: string[]; strategy: Strategy } {
  const session = requireSession(system, input.sessionId);
  const strategy = parseStrategy(input.strategy);
  const hash = strategyHash(strategy);
  const rules = describeRules(strategy, volumeMeasurement());
  system.store.updateChatSession(session.id, { draftJson: JSON.stringify(strategy), draftHash: hash, pendingJson: null, updatedAt: system.engine.now() });
  return { hash, rules, strategy };
}

export function approveDraft(system: TradingSystem, input: { sessionId: string; owner: string; draftHash: string; confirm: boolean }): { agentId: string; rules: string[]; paper: true } {
  if (input.confirm !== true) throw new TradingError("CONFIRMATION_REQUIRED", "Approve the exact rules before the agent can start");
  const session = requireSession(system, input.sessionId);
  if (!session.draftJson || !session.draftHash) throw new TradingError("DRAFT_MISSING", "There is no strategy draft to approve");
  if (input.draftHash !== session.draftHash) throw new TradingError("DRAFT_MISMATCH", "The approved hash does not match the draft on screen");
  const owner = input.owner.toLowerCase();
  const paper = system.engine.paperIdentity();
  if (owner !== paper.address) throw new TradingError("OWNER_MISMATCH", "Approve with the paper wallet shown in this workspace");
  const strategy = parseStrategy(JSON.parse(session.draftJson));
  if (strategyHash(strategy) !== session.draftHash) throw new TradingError("DRAFT_MISMATCH", "Stored draft hash does not match the strategy");
  const agent = system.engine.createAgent({ owner, name: strategy.name, strategy });
  const notional = strategy.entry.order.notionalUsd;
  const exitSlippage = (strategy.exits?.length ? strategy.exits : [strategy.exit]).map((leg) => leg.order.slippageBps);
  const slippage = Math.max(strategy.entry.order.slippageBps, ...exitSlippage);
  const body = {
    owner,
    allowedMarkets: strategy.watch.markets,
    allowedSides: ["BUY", "SELL"],
    maxNotionalUsd: notional,
    totalSpendCapUsd: notional,
    dailySpendCapUsd: notional,
    maxSlippageBps: slippage,
    expiresAt: new Date(system.engine.clockMs() + 24 * 60 * 60 * 1000).toISOString(),
    nonce: `chat-${agent.id}`,
  };
  const { message } = system.engine.delegationIntent(agent.id, body);
  const signed = system.engine.paperSign(message);
  system.engine.grantPermission(agent.id, { ...body, signature: signed.signature });
  system.store.updateChatSession(session.id, { updatedAt: system.engine.now() });
  return { agentId: agent.id, rules: describeRules(strategy, volumeMeasurement()), paper: true };
}

function requireSession(system: TradingSystem, sessionId: string) {
  const session = system.store.getChatSession(sessionId);
  if (!session) throw new TradingError("SESSION_NOT_FOUND", "Chat session not found", 404);
  return session;
}

async function researchMarkets(system: TradingSystem, topic: "markets" | "market" | "chain", selected: Awaited<ReturnType<TradingSystem["engine"]["listMarkets"]>>[number] | undefined) {
  const markets = await system.engine.listMarkets();
  const sources = markets.map((market) => marketSource(market, system));
  if (topic === "markets") {
    const lines = markets.map((market) => `${market.symbol} price ${market.priceUsd ?? "missing"} USD, 24h volume ${market.volume24hUsd ?? "missing"}, liquidity ${market.liquidityUsd ?? "missing"}, 15m volume ${market.volume15mUsd ?? "missing"} vs previous ${market.volumePrev15mUsd ?? "missing"}. Source ${market.fixtureLabel ?? market.sourceLabel}.`);
    return {
      reply: [`Supported paper markets are fixture-backed.`, ...lines, `Verified chain pool, separate from the paper book: WETH/${VERIFIED_VENUE.tokenSymbol} fee ${VERIFIED_VENUE.fee} at ${VERIFIED_VENUE.pool}. Agents do not trade that pool until on-chain delegation is verified.`].join("\n"),
      sources: [...sources, venueSource()],
    };
  }
  if (topic === "chain") {
    const live = await readPoolLiquidity();
    return {
      reply: live.ok
        ? `Live Robinhood testnet read. WETH/${VERIFIED_VENUE.tokenSymbol} pool ${VERIFIED_VENUE.pool} fee ${VERIFIED_VENUE.fee}. ${live.detail}`
        : `Chain read failed or is missing. Last operator note: WETH/${VERIFIED_VENUE.tokenSymbol} pool ${VERIFIED_VENUE.pool}. ${live.detail}`,
      sources: [{ id: VERIFIED_VENUE.pool, label: VERIFIED_VENUE.label, observedAt: live.observedAt, freshness: live.ok ? "fresh" as const : "missing" as const, detail: live.detail }],
    };
  }
  if (!selected) return { reply: "No supported market is loaded.", sources };
  const age = selected.observedAt ? system.engine.clockMs() - Date.parse(selected.observedAt) : Number.POSITIVE_INFINITY;
  const fresh = Number.isFinite(age) && age <= system.flags.marketMaxAgeMs;
  return {
    reply: [
      `${selected.symbol} is ${selected.priceUsd ?? "missing"} USD.`,
      `24h volume ${selected.volume24hUsd ?? "missing"}. Liquidity ${selected.liquidityUsd ?? "missing"}.`,
      `15-minute volume ${selected.volume15mUsd ?? "missing"} versus previous ${selected.volumePrev15mUsd ?? "missing"}. ${volumeMeasurement()}`,
      fresh ? "The book observation is inside the freshness window." : "This observation is stale or missing, so a new agent order would be blocked.",
      `Labeled ${selected.fixtureLabel ?? selected.sourceLabel}.`,
    ].join(" "),
    sources: [marketSource(selected, system)],
  };
}

function explainLatest(system: TradingSystem, focus: "buy" | "sell" | "skip", pairId: string) {
  const orders = system.engine.listOrders().filter((order) => !pairId || order.pairId === pairId).sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  const wanted = focus === "skip"
    ? orders.find((order) => order.status === "SKIPPED" || order.status === "BLOCKED")
    : orders.find((order) => order.side === (focus === "sell" ? "SELL" : "BUY") && (order.status === "SETTLED" || order.status === "SKIPPED" || order.status === "BLOCKED"));
  if (!wanted) {
    return {
      reply: `I do not have a ${focus} order on this book. That evidence is missing, so I will not invent a reason.`,
      sources: [{ id: "orders", label: "order-history", observedAt: null, freshness: "missing" as const, detail: "No matching order" }],
    };
  }
  const detail = wanted.agentId ? safeAgent(system, wanted.agentId) : null;
  const evaluation = detail?.evaluations.find((row) => row.orderId === wanted.id) ?? null;
  const evidence = wanted.evidence as { fired?: Array<{ detail?: string }>; discoveryFixture?: string } | null;
  const fired = evidence?.fired?.map((item) => item.detail).filter(Boolean).join("; ") || "no fired rule on the order";
  const inputs = evaluation?.inputs as { priceUsd?: string; volume15mUsd?: string; volumePrev15mUsd?: string; observedAt?: string; discoveryFixture?: string } | undefined;
  return {
    reply: [
      `${wanted.side} ${wanted.status} order ${wanted.id}.`,
      `Reason: ${wanted.skipReason ?? evaluation?.reason ?? "the fired rules matched and the order settled"}.`,
      `Rules that fired: ${fired}.`,
      `Price ${inputs?.priceUsd ?? "not recorded"}. 15m volume ${inputs?.volume15mUsd ?? "not recorded"} vs previous ${inputs?.volumePrev15mUsd ?? "not recorded"}.`,
      `Observed ${inputs?.observedAt ?? wanted.createdAt}. Data label ${inputs?.discoveryFixture ?? evidence?.discoveryFixture ?? "unlabeled"}.`,
      `Record ${wanted.txRef ?? "no fill reference"}.`,
    ].join(" "),
    sources: [
      { id: wanted.id, label: "order", observedAt: wanted.createdAt, freshness: "fixture" as const, detail: `${wanted.status} ${wanted.txRef ?? ""}` },
      { id: evaluation?.id ?? "evaluation", label: "evaluation", observedAt: evaluation?.createdAt ?? null, freshness: evaluation ? "fixture" as const : "missing" as const, detail: evaluation?.reason ?? "no evaluation row" },
    ],
  };
}

function marketSource(market: { pairId: string; symbol: string; fixtureLabel: string | null; sourceLabel: string; observedAt: string | null } | undefined, system: TradingSystem): Source {
  if (!market) return { id: "market", label: "discovery", observedAt: null, freshness: "missing", detail: "No market" };
  const age = market.observedAt ? system.engine.clockMs() - Date.parse(market.observedAt) : Number.POSITIVE_INFINITY;
  const stale = !Number.isFinite(age) || age > system.flags.marketMaxAgeMs;
  return {
    id: market.pairId,
    label: market.fixtureLabel ?? market.sourceLabel,
    observedAt: market.observedAt,
    freshness: stale ? "stale" : market.fixtureLabel ? "fixture" : "fresh",
    detail: market.symbol,
  };
}

function venueSource(): Source {
  return {
    id: VERIFIED_VENUE.pool,
    label: VERIFIED_VENUE.label,
    observedAt: null,
    freshness: "fixture",
    detail: `V3 WETH/${VERIFIED_VENUE.tokenSymbol} fee ${VERIFIED_VENUE.fee}. Operator-verified addresses, not a live read unless you ask for the pool.`,
  };
}

async function readPoolLiquidity(): Promise<{ ok: boolean; detail: string; observedAt: string }> {
  const observedAt = new Date().toISOString();
  try {
    const liquidity = await rpc("eth_call", [{ to: VERIFIED_VENUE.pool, data: "0x1a686502" }, "latest"]);
    const value = BigInt(String(liquidity));
    return { ok: value > 0n, detail: `Pool liquidity() = ${value.toString()} at ${observedAt}.`, observedAt };
  } catch (error) {
    const message = error instanceof Error ? error.message : "rpc failed";
    return { ok: false, detail: `Live pool read missing: ${message}`, observedAt };
  }
}

function safeAgent(system: TradingSystem, agentId: string) {
  try {
    return system.engine.agentDetail(agentId);
  } catch {
    return null;
  }
}

async function rpc(method: string, params: unknown[]): Promise<unknown> {
  const response = await fetch(VERIFIED_VENUE.rpc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(8000),
  });
  const body = (await response.json()) as { result?: unknown; error?: { message?: string } };
  if (body.error) throw new Error(body.error.message ?? "rpc error");
  return body.result;
}
