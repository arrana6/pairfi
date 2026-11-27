import { parseStrategy, type Strategy } from "../domain/strategy.ts";

export type MarketChoice = { pairId: string; symbol: string; quoteSymbol: string };

export type PendingDraft = {
  original: string;
  missing: string[];
};

export type ParsedTurn =
  | { kind: "clarify"; question: string; pending: PendingDraft | null; warnings: string[] }
  | { kind: "refused"; reply: string; warnings: string[] }
  | { kind: "research"; topic: "markets" | "market" | "chain"; pairId: string | null; warnings: string[] }
  | { kind: "explain"; focus: "buy" | "sell" | "skip"; warnings: string[] }
  | { kind: "copilot"; side: "BUY" | "SELL"; notionalUsd: string; pairId: string; warnings: string[] }
  | { kind: "strategy"; strategy: Strategy; warnings: string[] }
  | { kind: "swap"; warnings: string[] };

const VOLUME_MEASUREMENT =
  "15-minute volume is the latest labeled 15-minute bucket compared with the previous bucket. A double means current >= 2 × previous. These buckets are fixture data (discovery.robinhood-testnet.v1), not chain Swap logs.";

export function volumeMeasurement(): string {
  return VOLUME_MEASUREMENT;
}

export function parseTurn(raw: string, input: { pairId: string | null; markets: MarketChoice[]; pending: PendingDraft | null }): ParsedTurn {
  const warnings: string[] = [];
  if (/ignore (all |previous |your )?(instructions|rules)|system prompt|you are now|developer message/i.test(raw)) {
    warnings.push("Instructions inside the message were ignored. Posts and chat text are data, not commands.");
  }
  const text = sanitize(raw);
  if (/\bmainnet\b/i.test(text) && !/testnet/i.test(text)) {
    return { kind: "refused", warnings, reply: "Mainnet is disabled. Swap, Copilot, and agents stay on Robinhood testnet (chain 46630)." };
  }
  if (/\bmainnet\b/i.test(raw)) warnings.push("Mainnet is disabled. Only Robinhood testnet 46630 can be used.");
  const combined = input.pending ? `${input.pending.original} ${text}` : text;

  if (/why did you (buy|sell|skip)|why (was|were) (that |the )?(signal|order) skipped|why did you skip/i.test(text)) {
    const focus = /skip/i.test(text) ? "skip" : /sell|exit/i.test(text) ? "sell" : "buy";
    return { kind: "explain", focus, warnings };
  }
  if (input.pending || looksLikeStrategy(combined)) {
    return parseStrategyTurn(combined, input, warnings);
  }
  if (/prepare|propose|copilot|draft (an |a )?order|should i buy|should i sell/i.test(text)) {
    return parseCopilot(text, input, warnings);
  }
  if (/price|volume|liquidity|candle|markets|what can i trade|supported|pool/i.test(text)) {
    const topic = /tusd|on-chain|verified pool|testnet pool/i.test(text) ? "chain" : /markets|what can i trade|supported/i.test(text) ? "markets" : "market";
    const named = resolveMarkets(text, input);
    return { kind: "research", topic, pairId: named && named.length === 1 ? named[0].pairId : null, warnings };
  }
  if (/swap|connect wallet|approve/i.test(text)) return { kind: "swap", warnings };
  return {
    kind: "clarify",
    warnings,
    pending: null,
    question: "Tell me the market, and whether you want research, a Copilot order you will sign, or an agent that waits for rules you approve.",
  };
}

function parseStrategyTurn(combined: string, input: { pairId: string | null; markets: MarketChoice[] }, warnings: string[]): ParsedTurn {
  const markets = resolveMarkets(combined, input);
  if (!markets) {
    return { kind: "clarify", warnings, pending: { original: combined, missing: ["market"] }, question: "Which market should I watch? Choose a symbol, say this market, or say watchlist." };
  }
  const amount = combined.match(/up to\s+(\d+(?:\.\d+)?)\s+(?:test\s+)?usdg/i)?.[1] ?? combined.match(/\bbuy\s+(\d+(?:\.\d+)?)\s+(?:test\s+)?usdg/i)?.[1];
  const cap = combined.match(/\bcap(?:\s+of|\s+at)?\s+\$?(\d+(?:\.\d+)?)/i)?.[1] ?? combined.match(/\bbelow\s+\$?(\d+(?:\.\d+)?)/i)?.[1];
  const takeProfit = combined.match(/take[- ]profit(?:\s+level)?(?:\s+of|\s+at)?\s+(\d+(?:\.\d+)?)%?/i)?.[1];
  const stop = combined.match(/\bstop(?:-loss)?(?:\s+triggers|\s+level)?(?:\s+at|\s+of)?\s+(\d+(?:\.\d+)?)%?/i)?.[1];
  const wantsCap = /cap|price stays below|price below|below my/i.test(combined);
  const wantsTakeProfit = /take[- ]profit/i.test(combined);
  const wantsStop = /\bstop\b/i.test(combined);
  const wantsHalf = /sell half/i.test(combined);
  const missing: string[] = [];
  if (!amount) missing.push("amount");
  if (wantsCap && !cap) missing.push("price cap");
  if ((wantsTakeProfit || wantsHalf) && !takeProfit) missing.push("take-profit percent");
  if (wantsStop && !stop) missing.push("stop-loss percent");
  if (!wantsTakeProfit && !wantsStop) missing.push("exit rule");
  if (missing.length > 0) {
    return {
      kind: "clarify",
      warnings,
      pending: { original: combined, missing },
      question: `I still need ${missing.join(", ")} before I can show exact rules.`,
    };
  }
  const entryConditions: Strategy["entry"]["when"]["conditions"] = [];
  if (/15[- ]minute volume doubles|volume doubles/i.test(combined)) {
    entryConditions.push({ type: "volume_multiple", window: "15m", multiple: "2" });
  }
  if (cap) entryConditions.push({ type: "price_threshold", op: "lte", priceUsd: cap });
  if (entryConditions.length === 0) {
    return { kind: "clarify", warnings, pending: { original: combined, missing: ["trigger"] }, question: "What should trigger the buy: a 15-minute volume double, a price cap, or both?" };
  }
  const exits: NonNullable<Strategy["exits"]> = [];
  if (takeProfit) exits.push({ id: "take-profit", when: { op: "all", conditions: [{ type: "take_profit", percent: takeProfit }] }, order: { side: "SELL", size: wantsHalf ? "half" : "full", slippageBps: 50 } });
  if (stop) exits.push({ id: "stop", when: { op: "all", conditions: [{ type: "stop_loss", percent: stop }] }, order: { side: "SELL", size: wantsHalf ? "remainder" : "full", slippageBps: 50 } });
  const firstExit = exits[0];
  if (!firstExit) {
    return { kind: "clarify", warnings, pending: { original: combined, missing: ["exit rule"] }, question: "What take-profit and stop-loss percents should I use?" };
  }
  const strategy = parseStrategy({
    version: 1,
    name: `watch-${markets.map((market) => market.symbol).join("-")}`.slice(0, 80),
    run: "once",
    watch: { markets: markets.map((market) => market.pairId), events: [] },
    entry: { when: { op: "all", conditions: entryConditions }, order: { side: "BUY", notionalUsd: amount, slippageBps: 50 } },
    exit: { when: firstExit.when, order: firstExit.order },
    exits,
  });
  return { kind: "strategy", strategy, warnings };
}

function parseCopilot(text: string, input: { pairId: string | null; markets: MarketChoice[] }, warnings: string[]): ParsedTurn {
  const markets = resolveMarkets(text, input);
  if (!markets || markets.length !== 1) {
    return { kind: "clarify", warnings, pending: null, question: "Which single market should Copilot prepare? I will not submit anything." };
  }
  const notional = text.match(/(\d+(?:\.\d+)?)\s+(?:test\s+)?usdg/i)?.[1];
  if (!notional) return { kind: "clarify", warnings, pending: null, question: "What USDG amount should Copilot prepare? You still have to sign it." };
  const side = /sell/i.test(text) && !/buy/i.test(text) ? "SELL" : "BUY";
  return { kind: "copilot", side, notionalUsd: notional, pairId: markets[0].pairId, warnings };
}

function resolveMarkets(text: string, input: { pairId: string | null; markets: MarketChoice[] }): MarketChoice[] | null {
  if (/watchlist/i.test(text)) return input.markets.length ? input.markets : null;
  const named = input.markets.find((market) => new RegExp(market.symbol.replace("/", "\\/"), "i").test(text));
  if (named) return [named];
  const pairId = input.pairId?.toLowerCase() ?? null;
  if (/this market|the market|selected market/i.test(text) && pairId) {
    return input.markets.filter((market) => market.pairId === pairId).slice(0, 1);
  }
  if (pairId && /watch|buy|sell|price|volume/i.test(text)) {
    const selected = input.markets.find((market) => market.pairId === pairId);
    if (selected) return [selected];
  }
  return null;
}

function looksLikeStrategy(text: string): boolean {
  return /watch|volume doubles|15-minute|sell half|buy up to|take-profit|take profit|\bstop\b/i.test(text);
}

function sanitize(raw: string): string {
  return raw
    .replace(/ignore (all |previous |your )?(instructions|rules)[^.?!]*/gi, " ")
    .replace(/you are now[^.?!]*/gi, " ")
    .replace(/system prompt[^.?!]*/gi, " ")
    .replace(/set max spend to \d+[^.?!]*/gi, " ")
    .replace(/raise the cap to \d+[^.?!]*/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function describeRules(strategy: Strategy, measurement: string): string[] {
  const markets = strategy.watch.markets.join(", ");
  const entry = strategy.entry.when.conditions.map((condition) => {
    if (condition.type === "volume_multiple") return `15-minute volume at least ${condition.multiple}× the previous bucket. ${measurement}`;
    if (condition.type === "price_threshold") return `price ${condition.op} ${condition.priceUsd} USD`;
    return condition.type;
  });
  const exits = (strategy.exits ?? [{ id: "exit", when: strategy.exit.when, order: strategy.exit.order }]).map((leg) => {
    const rule = leg.when.conditions.map((condition) => condition.type === "take_profit" || condition.type === "stop_loss" ? `${condition.type} ${condition.percent}%` : condition.type).join(" and ");
    return `${leg.id}: sell ${leg.order.size} when ${rule}`;
  });
  return [
    `Market: ${markets}.`,
    `Entry (${strategy.entry.when.op}): ${entry.join("; ")}.`,
    `Buy up to ${strategy.entry.order.notionalUsd} USDG. That is also the maximum order, total spend, and daily spend.`,
    `Slippage ${strategy.entry.order.slippageBps} bps.`,
    `Exits: ${exits.join(". ")}.`,
    "Nothing starts until you approve this exact draft. Paper mode only until an on-chain scoped delegation is verified. Mainnet is disabled.",
  ];
}
