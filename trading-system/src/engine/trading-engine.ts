import { randomUUID } from "node:crypto";
import { assertRecoveredSigner } from "../adapters/wallet/signature.ts";
import type { DiscoveryClient } from "../adapters/discovery/types.ts";
import type { EvidenceBundle, EvidenceClient } from "../adapters/evidence/types.ts";
import type { ExecutionVenue } from "../adapters/venue/types.ts";
import type { FillReceipt } from "../adapters/venue/types.ts";
import { liveAutonomousGate, type ExecutionFlags } from "../config.ts";
import { isUniqueConstraint, TradingError } from "../domain/errors.ts";
import { delegationMessage, orderIntentMessage, revocationMessage, type DelegationIntent } from "../domain/messages.ts";
import { FIXTURE_EVENTS, ROBINHOOD_TESTNET_CHAIN_ID } from "../domain/robinhood.ts";
import { parseStrategy, type StrategyEvent } from "../domain/strategy.ts";
import { formatUnits, formatUsd, parseUnits, parseUsd, spotPriceUsdMicro, usdToRaw } from "../domain/units.ts";
import type { AgentRow, MarketRow, OrderRow, PermissionRow, Store } from "../db/store.ts";
import { amountOut, applySlippage, quotedFee } from "./amm.ts";
import { decideAutonomousPolicy } from "./policy.ts";
import { evaluateGroup, signalFingerprint } from "./strategy-eval.ts";

export type QuoteView = {
  quoteId: string;
  pairId: string;
  symbol: string;
  chainId: number;
  side: "BUY" | "SELL";
  amountIn: string;
  amountInRaw: string;
  expectedOut: string;
  expectedOutRaw: string;
  minOut: string;
  minOutRaw: string;
  price: string;
  fee: string;
  feeAsset: string;
  slippageBps: number;
  priceImpactBps: number;
  route: unknown;
  expiresAt: string;
  venue: string;
  fixtureLabel: string | null;
};

export type OrderView = {
  id: string;
  mode: string;
  pairId: string;
  side: "BUY" | "SELL";
  status: string;
  wallet: string;
  agentId: string | null;
  quoteId: string | null;
  proposalId: string | null;
  amountIn: string;
  amountOut: string | null;
  minOut: string;
  fee: string | null;
  slippageBps: number;
  notionalUsd: string;
  idempotencyKey: string;
  skipReason: string | null;
  txRef: string | null;
  evidence: unknown;
  duplicate: boolean;
  createdAt: string;
  updatedAt: string;
};

export type TickResult = {
  action: string;
  agentId?: string;
  order?: OrderView;
  reason?: string;
  message?: string;
};

function nid(prefix: string): string {
  return `${prefix}_${randomUUID()}`;
}

export class TradingEngine {
  private readonly store: Store;
  private readonly discovery: DiscoveryClient;
  private readonly evidence: EvidenceClient;
  private readonly venue: ExecutionVenue;
  private readonly flags: ExecutionFlags;
  private readonly clock: () => Date;

  constructor(
    store: Store,
    discovery: DiscoveryClient,
    evidence: EvidenceClient,
    venue: ExecutionVenue,
    flags: ExecutionFlags,
    clock: () => Date = () => new Date(),
  ) {
    this.store = store;
    this.discovery = discovery;
    this.evidence = evidence;
    this.venue = venue;
    this.flags = flags;
    this.clock = clock;
  }

  now(): string {
    return this.clock().toISOString();
  }

  async listMarkets() {
    return this.discovery.listMarkets();
  }

  async getMarket(pairId: string) {
    return this.discovery.getMarket(pairId);
  }

  requestQuote(input: { pairId: string; side: "BUY" | "SELL"; amountIn?: string; notionalUsd?: string; slippageBps: number }): QuoteView {
    const market = this.requireBook(input.pairId);
    this.assertTradable(market);
    this.assertBps(input.slippageBps);
    const amountIn = this.resolveAmountIn(market, input.side, input.amountIn, input.notionalUsd);
    const quote = this.price(market, input.side, amountIn, input.slippageBps);
    this.store.insertQuote(quote.row);
    this.audit("quote", "quote.created", quote.row.id, { pairId: market.pairId, side: input.side, venue: market.venue });
    return quote.view;
  }

  intentForQuote(quoteId: string, wallet: string): { message: string } {
    const quote = this.requireQuote(quoteId);
    const market = this.requireBook(quote.pairId);
    return {
      message: orderIntentMessage({
        chainId: market.chainId,
        pairId: market.pairId,
        side: quote.side,
        amountIn: quote.amountIn,
        minOut: quote.minOut,
        quoteId: quote.id,
        expiry: quote.expiresAt,
        wallet,
      }),
    };
  }

  executeSigned(input: { mode: "manual" | "copilot"; quoteId: string; wallet: string; signature: string; proposalId?: string }): OrderView {
    if (input.mode !== "manual" && input.mode !== "copilot") {
      throw new TradingError("MODE_INVALID", "Signed execution is only for manual or copilot orders");
    }
    const quote = this.requireQuote(input.quoteId);
    const market = this.requireBook(quote.pairId);
    if (Date.parse(quote.expiresAt) <= this.clock().getTime()) {
      throw new TradingError("QUOTE_EXPIRED", "Quote expired before signature execution");
    }
    const wallet = input.wallet.toLowerCase();
    const message = orderIntentMessage({
      chainId: market.chainId,
      pairId: market.pairId,
      side: quote.side,
      amountIn: quote.amountIn,
      minOut: quote.minOut,
      quoteId: quote.id,
      expiry: quote.expiresAt,
      wallet,
    });
    assertRecoveredSigner(message, input.signature, wallet);
    const tokenIn = quote.side === "BUY" ? market.quoteAddress : market.baseAddress;
    if (this.store.getBalance(wallet, tokenIn) < BigInt(quote.amountIn)) {
      throw new TradingError("INSUFFICIENT_BALANCE", "Paper ledger balance is below the signed amount");
    }

    let evidence: unknown = null;
    if (input.mode === "copilot") {
      if (!input.proposalId) throw new TradingError("PROPOSAL_REQUIRED", "Copilot execution requires the proposal id");
      const proposal = this.store.getProposal(input.proposalId);
      if (!proposal) throw new TradingError("PROPOSAL_NOT_FOUND", "Copilot proposal not found", 404);
      if (proposal.quoteId !== quote.id) throw new TradingError("PROPOSAL_MISMATCH", "Proposal does not match the signed quote");
      if (proposal.status === "EXECUTED" && proposal.orderId) {
        const existing = this.store.getOrder(proposal.orderId);
        if (existing) return this.viewOrder(existing, true);
      }
      if (proposal.status !== "PROPOSED") throw new TradingError("PROPOSAL_CLOSED", "Copilot proposal is not open for signature");
      evidence = JSON.parse(proposal.evidenceJson);
    }

    const key = `${input.mode}:${input.proposalId ?? quote.id}:${wallet}`;
    const existing = this.store.getOrderByIdempotency(key);
    if (existing) return this.finishExisting(existing);

    const createdAt = this.now();
    const order: OrderRow = {
      id: nid("ord"),
      mode: input.mode,
      pairId: market.pairId,
      side: quote.side,
      status: "SUBMITTING",
      wallet,
      agentId: null,
      quoteId: quote.id,
      proposalId: input.proposalId ?? null,
      amountIn: quote.amountIn,
      amountOut: null,
      minOut: quote.minOut,
      fee: quote.fee,
      slippageBps: quote.slippageBps,
      notionalUsdMicro: this.notional(market, quote.side, BigInt(quote.amountIn)).toString(),
      idempotencyKey: key,
      signature: input.signature,
      evidenceJson: evidence ? JSON.stringify(evidence) : null,
      skipReason: null,
      txRef: null,
      createdAt,
      updatedAt: createdAt,
    };
    this.insertFresh(order, { message: "signature verified" });
    return this.finishExisting(order);
  }

  async analyze(pairId: string): Promise<{ market: unknown; evidence: EvidenceBundle }> {
    const market = await this.discovery.getMarket(pairId);
    if (!market) throw new TradingError("MARKET_NOT_FOUND", "Discovery has no market with that id", 404);
    const bundle = await this.evidence.analyze(market.pairId, {
      priceUsd: market.priceUsd,
      change24h: market.change24h,
      volume24hUsd: market.volume24hUsd,
      liquidityUsd: market.liquidityUsd,
    });
    this.audit(market.pairId, "copilot.analyzed", market.pairId, {
      evidenceSource: bundle.source,
      fixtureLabel: bundle.fixtureLabel,
      signals: bundle.signals.length,
    });
    return { market, evidence: bundle };
  }

  async propose(input: { pairId: string; side: "BUY" | "SELL"; notionalUsd?: string; amountIn?: string; slippageBps: number }) {
    const analysis = await this.analyze(input.pairId);
    const quote = this.requestQuote(input);
    const now = this.now();
    const proposal = {
      id: nid("prp"),
      pairId: quote.pairId,
      side: input.side,
      notionalUsdMicro: input.notionalUsd ? parseUsd(input.notionalUsd).toString() : "0",
      slippageBps: input.slippageBps,
      quoteId: quote.quoteId,
      evidenceJson: JSON.stringify(analysis.evidence),
      status: "PROPOSED",
      orderId: null,
      createdAt: now,
      updatedAt: now,
    };
    this.store.insertProposal(proposal);
    this.audit(proposal.id, "copilot.proposed", proposal.id, {
      quoteId: quote.quoteId,
      autoExecute: false,
      fixtureLabel: analysis.evidence.fixtureLabel,
    });
    return {
      proposalId: proposal.id,
      status: "PROPOSED" as const,
      autoExecute: false,
      quote,
      evidence: analysis.evidence,
      market: analysis.market,
    };
  }

  createAgent(input: { owner: string; name: string; strategy: unknown }) {
    const strategy = parseStrategy(input.strategy);
    const now = this.now();
    const agent: AgentRow = {
      id: nid("agt"),
      owner: input.owner.toLowerCase(),
      name: input.name.trim(),
      strategy,
      status: "active",
      cycle: 0,
      createdAt: now,
      updatedAt: now,
    };
    this.store.insertAgent(agent);
    this.audit(agent.owner, "agent.created", agent.id, { name: agent.name, markets: strategy.watch.markets });
    return this.viewAgent(agent);
  }

  delegationIntent(agentId: string, input: Omit<DelegationIntent, "agentId" | "owner"> & { owner: string }): { message: string } {
    const agent = this.requireAgent(agentId);
    if (agent.owner !== input.owner.toLowerCase()) throw new TradingError("OWNER_MISMATCH", "Owner does not match the agent");
    return { message: delegationMessage({ ...input, agentId, owner: agent.owner }) };
  }

  grantPermission(agentId: string, input: Omit<DelegationIntent, "agentId" | "owner"> & { owner: string; signature: string }) {
    const agent = this.requireAgent(agentId);
    const owner = input.owner.toLowerCase();
    if (agent.owner !== owner) throw new TradingError("OWNER_MISMATCH", "Owner does not match the agent");
    if (this.store.getPermission(agentId)) throw new TradingError("PERMISSION_EXISTS", "Agent already has a delegation. Revoke it before granting another.");
    this.assertBps(input.maxSlippageBps);
    const intent: DelegationIntent = {
      agentId,
      owner,
      allowedMarkets: input.allowedMarkets.map((item) => item.toLowerCase()),
      allowedSides: input.allowedSides.map((item) => item.toUpperCase()),
      maxNotionalUsd: input.maxNotionalUsd,
      totalSpendCapUsd: input.totalSpendCapUsd,
      dailySpendCapUsd: input.dailySpendCapUsd,
      maxSlippageBps: input.maxSlippageBps,
      expiresAt: input.expiresAt,
      nonce: input.nonce,
    };
    const message = delegationMessage(intent);
    assertRecoveredSigner(message, input.signature, owner);
    const now = this.now();
    const row: PermissionRow = {
      id: nid("perm"),
      agentId,
      owner,
      allowedMarkets: intent.allowedMarkets,
      allowedSides: intent.allowedSides,
      maxNotionalUsdMicro: parseUsd(intent.maxNotionalUsd).toString(),
      totalSpendCapUsdMicro: parseUsd(intent.totalSpendCapUsd).toString(),
      dailySpendCapUsdMicro: parseUsd(intent.dailySpendCapUsd).toString(),
      maxSlippageBps: intent.maxSlippageBps,
      expiresAt: intent.expiresAt,
      revokedAt: null,
      nonce: intent.nonce,
      revision: 1,
      delegationSignature: input.signature,
      createdAt: now,
      updatedAt: now,
    };
    this.store.insertPermission(row);
    this.audit(owner, "permission.granted", agentId, {
      revision: row.revision,
      allowedMarkets: row.allowedMarkets,
      maxNotionalUsd: intent.maxNotionalUsd,
      expiresAt: row.expiresAt,
    });
    return row;
  }

  revocationIntent(agentId: string, owner: string, nonce: string): { message: string } {
    const agent = this.requireAgent(agentId);
    if (agent.owner !== owner.toLowerCase()) throw new TradingError("OWNER_MISMATCH", "Owner does not match the agent");
    return { message: revocationMessage({ agentId, owner: agent.owner, nonce }) };
  }

  revokePermission(agentId: string, input: { owner: string; nonce: string; signature: string }) {
    const agent = this.requireAgent(agentId);
    const owner = input.owner.toLowerCase();
    if (agent.owner !== owner) throw new TradingError("OWNER_MISMATCH", "Owner does not match the agent");
    const permission = this.store.getPermission(agentId);
    if (!permission) throw new TradingError("PERMISSION_MISSING", "Agent has no delegation to revoke", 404);
    if (permission.revokedAt) return permission;
    const message = revocationMessage({ agentId, owner, nonce: input.nonce });
    assertRecoveredSigner(message, input.signature, owner);
    const now = this.now();
    this.store.revokePermission(agentId, now);
    this.audit(owner, "permission.revoked", agentId, { nonce: input.nonce, revokedAt: now });
    return this.store.getPermission(agentId) as PermissionRow;
  }

  ingestEvent(input: { id?: string; kind: StrategyEvent["kind"]; pairId: string; verified?: boolean; payload: Record<string, unknown>; observedAt?: string; sourceLabel?: string }) {
    const event: StrategyEvent = {
      id: input.id ?? nid("evt"),
      kind: input.kind,
      pairId: input.pairId.toLowerCase(),
      verified: input.verified !== false,
      observedAt: input.observedAt ?? this.now(),
      payload: input.payload,
      sourceLabel: input.sourceLabel ?? `fixture:${FIXTURE_EVENTS}`,
    };
    this.store.insertEvent(event);
    this.audit("event-inbox", "event.ingested", event.id, { kind: event.kind, pairId: event.pairId, verified: event.verified, sourceLabel: event.sourceLabel });
    return event;
  }

  async evaluateAgent(agentId: string): Promise<TickResult> {
    const agent = this.requireAgent(agentId);
    if (agent.status !== "active") return { action: "idle", agentId, reason: agent.status };
    const strategy = agent.strategy;
    const pairId = strategy.watch.markets[0].toLowerCase();
    const discovered = await this.discovery.getMarket(pairId);
    if (!discovered || !discovered.priceUsd) return { action: "hold", agentId, reason: "market_unavailable" };
    const chart = await this.discovery.getChart(pairId);
    const position = this.store.getOpenPosition(agent.id, pairId);
    const snapshot = {
      pairId,
      priceUsdMicro: parseUsd(discovered.priceUsd),
      change24hBps: Math.round((discovered.change24h ?? 0) * 100),
      volume24hUsdMicro: parseUsd(discovered.volume24hUsd ?? "0"),
      liquidityUsdMicro: parseUsd(discovered.liquidityUsd ?? "0"),
      closesUsdMicro: chart.map((candle) => parseUsd(candle.c || "0")),
      position: position
        ? { id: position.id, quantity: BigInt(position.quantity), avgEntryUsdMicro: BigInt(position.avgEntryUsdMicro) }
        : null,
      events: this.store.listEvents(pairId),
    };
    const exitResult = evaluateGroup(strategy.exit.when, snapshot);
    const entryResult = evaluateGroup(strategy.entry.when, snapshot);
    if (snapshot.position && exitResult.ok) {
      return this.executeAutonomous(agent, "exit", exitResult.fired, snapshot.position);
    }
    if (!snapshot.position && entryResult.ok) {
      return this.executeAutonomous(agent, "entry", entryResult.fired, null);
    }
    return { action: "hold", agentId };
  }

  async tickAll(): Promise<TickResult[]> {
    const results: TickResult[] = [];
    for (const agent of this.store.listActiveAgents()) {
      try {
        results.push(await this.evaluateAgent(agent.id));
      } catch (error) {
        results.push({
          action: "error",
          agentId: agent.id,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return results;
  }

  attemptLiveAutonomous(agentId: string): never {
    const gate = liveAutonomousGate(this.flags);
    if (!gate.ok) {
      this.audit("live-gate", "live_gate.rejected", agentId, { unmet: gate.unmet, code: gate.code });
      throw new TradingError(gate.code, `Live autonomous execution rejected: ${gate.unmet.join("; ")}`, 403, { unmet: gate.unmet });
    }
    this.audit("live-gate", "live_gate.opened_but_unwired", agentId, {
      note: "Flags passed. No Robinhood Chain transaction was broadcast.",
    });
    throw new TradingError(
      "LIVE_VENUE_UNAVAILABLE",
      "Live autonomous gates passed, but the production route broadcaster and scoped wallet delegation check are not wired in Milestone 1. No order was submitted.",
      409,
    );
  }

  getOrder(id: string): { order: OrderView; events: { status: string; detail: unknown; createdAt: string }[] } {
    const order = this.store.getOrder(id);
    if (!order) throw new TradingError("ORDER_NOT_FOUND", "Order not found", 404);
    return { order: this.viewOrder(order, false), events: this.store.listOrderEvents(id) };
  }

  listAudit(filter: { entityId?: string; action?: string } = {}) {
    return this.store.listAudit(filter);
  }

  private executeAutonomous(
    agent: AgentRow,
    intent: "entry" | "exit",
    fired: { key: string; type: string; detail: string }[],
    position: { id: string; quantity: bigint; avgEntryUsdMicro: bigint } | null,
  ): TickResult {
    const strategy = agent.strategy;
    const spec = intent === "entry" ? strategy.entry.order : strategy.exit.order;
    const pairId = strategy.watch.markets[0].toLowerCase();
    const market = this.requireBook(pairId);
    const permission = this.store.getPermission(agent.id);
    const side = spec.side;
    const amountIn = intent === "entry"
      ? this.resolveAmountIn(market, "BUY", undefined, strategy.entry.order.notionalUsd)
      : position?.quantity ?? 0n;
    const notional = this.notional(market, side, amountIn);
    const revision = permission?.revision ?? 0;
    const fingerprint = signalFingerprint(fired);
    const key = intent === "entry"
      ? `auto:${agent.id}:entry:c${agent.cycle}:r${revision}:${fingerprint}`
      : `auto:${agent.id}:exit:pos:${position?.id ?? "none"}:r${revision}`;
    const existing = this.store.getOrderByIdempotency(key);
    if (existing) return { action: existing.status === "SUBMITTING" ? "resume" : "duplicate", agentId: agent.id, order: this.finishExisting(existing) };

    const dayStart = new Date(Date.UTC(this.clock().getUTCFullYear(), this.clock().getUTCMonth(), this.clock().getUTCDate())).toISOString();
    const decision = decideAutonomousPolicy({
      permission,
      pairId,
      side,
      notionalUsdMicro: notional,
      slippageBps: spec.slippageBps,
      totalSpendUsdMicro: this.store.totalSpend(agent.id),
      dailySpendUsdMicro: this.store.spendSince(agent.id, dayStart),
      now: this.clock(),
    });
    const attachment = {
      source: "strategy",
      intent,
      fired,
      discovery: this.discovery.source,
      discoveryFixture: this.discovery.fixtureLabel,
    };
    if (!decision.ok) {
      const order = this.terminalOrder({
        agent,
        market,
        side,
        amountIn,
        minOut: 0n,
        notional,
        key,
        status: decision.disposition,
        reason: `${decision.code}: ${decision.message}`,
        evidence: attachment,
        slippageBps: spec.slippageBps,
      });
      return { action: decision.disposition.toLowerCase(), agentId: agent.id, reason: decision.code, order };
    }

    const tokenIn = side === "BUY" ? market.quoteAddress : market.baseAddress;
    if (this.store.getBalance(agent.owner, tokenIn) < amountIn) {
      const order = this.terminalOrder({
        agent,
        market,
        side,
        amountIn,
        minOut: 0n,
        notional,
        key,
        status: "SKIPPED",
        reason: "INSUFFICIENT_BALANCE: paper ledger cannot fund the order",
        evidence: attachment,
        slippageBps: spec.slippageBps,
      });
      return { action: "skipped", agentId: agent.id, reason: "INSUFFICIENT_BALANCE", order };
    }

    const quote = this.price(market, side, amountIn, spec.slippageBps);
    this.store.insertQuote(quote.row);
    if (quote.row.priceImpactBps > (permission?.maxSlippageBps ?? spec.slippageBps)) {
      const order = this.terminalOrder({
        agent,
        market,
        side,
        amountIn,
        minOut: BigInt(quote.row.minOut),
        notional,
        key,
        status: "SKIPPED",
        reason: "SLIPPAGE_EXCEEDED: pool impact is above the delegation max",
        evidence: attachment,
        slippageBps: spec.slippageBps,
        quoteId: quote.row.id,
      });
      return { action: "skipped", agentId: agent.id, reason: "SLIPPAGE_EXCEEDED", order };
    }

    const createdAt = this.now();
    const order: OrderRow = {
      id: nid("ord"),
      mode: "autonomous",
      pairId: market.pairId,
      side,
      status: "SUBMITTING",
      wallet: agent.owner,
      agentId: agent.id,
      quoteId: quote.row.id,
      proposalId: null,
      amountIn: amountIn.toString(),
      amountOut: null,
      minOut: quote.row.minOut,
      fee: quote.row.fee,
      slippageBps: spec.slippageBps,
      notionalUsdMicro: notional.toString(),
      idempotencyKey: key,
      signature: permission?.delegationSignature ?? null,
      evidenceJson: JSON.stringify(attachment),
      skipReason: null,
      txRef: null,
      createdAt,
      updatedAt: createdAt,
    };
    const inserted = this.insertFresh(order, { intent, fired });
    if (inserted.duplicate) {
      const raced = this.store.getOrderByIdempotency(key) ?? order;
      return { action: "duplicate", agentId: agent.id, order: this.finishExisting(raced) };
    }
    return { action: intent, agentId: agent.id, order: this.finishExisting(order) };
  }

  private finishExisting(order: OrderRow): OrderView {
    if (order.status === "SETTLED" || order.status === "SKIPPED" || order.status === "BLOCKED" || order.status === "REJECTED") {
      return this.viewOrder(order, true);
    }
    const receipt = this.venue.getReceipt(order.idempotencyKey) ?? this.venue.submit({
      idempotencyKey: order.idempotencyKey,
      orderId: order.id,
      pairId: order.pairId,
      side: order.side,
      wallet: order.wallet,
      amountIn: BigInt(order.amountIn),
      minOut: BigInt(order.minOut),
    });
    return this.settle(order, receipt);
  }

  private settle(order: OrderRow, fill: FillReceipt): OrderView {
    return this.store.transaction(() => {
      const current = this.store.getOrder(order.id) ?? order;
      if (current.status === "SETTLED") return this.viewOrder(current, true);
      const updatedAt = this.now();
      this.store.updateOrder(current.id, {
        status: "SETTLED",
        amountOut: fill.amountOut,
        fee: fill.fee,
        txRef: fill.txRef,
        updatedAt,
      });
      this.store.appendOrderEvent(current.id, "SETTLED", { txRef: fill.txRef, amountOut: fill.amountOut }, updatedAt);
      this.audit(current.wallet, "order.settled", current.id, { mode: current.mode, txRef: fill.txRef, side: current.side });
      if (current.agentId) {
        const agent = this.store.getAgent(current.agentId);
        if (current.side === "BUY") {
          this.store.insertPosition({
            id: nid("pos"),
            agentId: current.agentId,
            wallet: current.wallet,
            pairId: current.pairId,
            quantity: fill.amountOut,
            avgEntryUsdMicro: this.executionPrice(this.requireBook(current.pairId), "BUY", BigInt(fill.amountIn), BigInt(fill.amountOut)).toString(),
            status: "open",
            openedAt: updatedAt,
            closedAt: null,
          });
          this.store.recordSpend(current.agentId, current.id, current.notionalUsdMicro, updatedAt);
        } else {
          const position = this.store.getOpenPosition(current.agentId, current.pairId);
          if (position) this.store.closePosition(position.id, updatedAt);
          if (agent?.strategy.run === "once") this.store.setAgentStatus(agent.id, "completed", updatedAt);
          else if (agent) this.store.bumpCycle(agent.id, updatedAt);
        }
      }
      if (current.proposalId) this.store.markProposal(current.proposalId, "EXECUTED", current.id, updatedAt);
      return this.viewOrder(this.store.getOrder(current.id) as OrderRow, false);
    });
  }

  private terminalOrder(input: {
    agent: AgentRow;
    market: MarketRow;
    side: "BUY" | "SELL";
    amountIn: bigint;
    minOut: bigint;
    notional: bigint;
    key: string;
    status: "SKIPPED" | "BLOCKED";
    reason: string;
    evidence: unknown;
    slippageBps: number;
    quoteId?: string;
  }): OrderView {
    const now = this.now();
    const order: OrderRow = {
      id: nid("ord"),
      mode: "autonomous",
      pairId: input.market.pairId,
      side: input.side,
      status: input.status,
      wallet: input.agent.owner,
      agentId: input.agent.id,
      quoteId: input.quoteId ?? null,
      proposalId: null,
      amountIn: input.amountIn.toString(),
      amountOut: null,
      minOut: input.minOut.toString(),
      fee: null,
      slippageBps: input.slippageBps,
      notionalUsdMicro: input.notional.toString(),
      idempotencyKey: input.key,
      signature: null,
      evidenceJson: JSON.stringify(input.evidence),
      skipReason: input.reason,
      txRef: null,
      createdAt: now,
      updatedAt: now,
    };
    const saved = this.insertFresh(order, { reason: input.reason });
    if (!saved.duplicate) {
      this.audit(input.agent.owner, input.status === "BLOCKED" ? "order.blocked" : "order.skipped", order.id, {
        reason: input.reason,
        beforeSubmission: true,
      });
    }
    return saved.order;
  }

  private insertFresh(order: OrderRow, detail: unknown): { order: OrderView; duplicate: boolean } {
    try {
      this.store.transaction(() => {
        this.store.insertOrder(order);
        this.store.appendOrderEvent(order.id, order.status, detail, order.createdAt);
        if (order.status === "SUBMITTING") {
          this.audit(order.wallet, "order.submitting", order.id, { mode: order.mode, idempotencyKey: order.idempotencyKey });
        }
      });
      return { order: this.viewOrder(order, false), duplicate: false };
    } catch (error) {
      if (!isUniqueConstraint(error)) throw error;
      const existing = this.store.getOrderByIdempotency(order.idempotencyKey);
      if (!existing) throw error;
      return { order: this.viewOrder(existing, true), duplicate: true };
    }
  }

  private price(market: MarketRow, side: "BUY" | "SELL", amountIn: bigint, slippageBps: number): { row: QuoteRowInsert; view: QuoteView } {
    const reserveBase = BigInt(market.reserveBase);
    const reserveQuote = BigInt(market.reserveQuote);
    const reserveIn = side === "BUY" ? reserveQuote : reserveBase;
    const reserveOut = side === "BUY" ? reserveBase : reserveQuote;
    const expected = amountOut(amountIn, reserveIn, reserveOut, market.feeBps);
    if (expected <= 0n) throw new TradingError("AMOUNT_TOO_SMALL", "Amount is too small to quote");
    const minOut = applySlippage(expected, slippageBps);
    const spot = spotPriceUsdMicro({
      reserveBase,
      reserveQuote,
      baseDecimals: market.baseDecimals,
      quoteDecimals: market.quoteDecimals,
      quotePriceUsdMicro: BigInt(market.quotePriceUsdMicro),
    });
    const exec = this.executionPrice(market, side, amountIn, expected);
    const impact = spot === 0n ? 0 : Number(((exec > spot ? exec - spot : spot - exec) * 10_000n) / spot);
    const now = this.clock();
    const inDecimals = side === "BUY" ? market.quoteDecimals : market.baseDecimals;
    const outDecimals = side === "BUY" ? market.baseDecimals : market.quoteDecimals;
    const feeAsset = side === "BUY" ? market.quoteSymbol : market.baseSymbol;
    const route = {
      venue: market.venue,
      fixtureLabel: market.fixtureLabel,
      chainId: market.chainId,
      dex: market.dex,
      router: market.router,
      factory: market.factory,
      path: side === "BUY" ? [market.quoteAddress, market.baseAddress] : [market.baseAddress, market.quoteAddress],
      hops: 1,
      feeBps: market.feeBps,
    };
    const row = {
      id: nid("quo"),
      pairId: market.pairId,
      side,
      amountIn: amountIn.toString(),
      expectedOut: expected.toString(),
      minOut: minOut.toString(),
      fee: quotedFee(amountIn, market.feeBps).toString(),
      feeAsset,
      priceUsdMicro: exec.toString(),
      slippageBps,
      priceImpactBps: impact,
      routeJson: JSON.stringify(route),
      expiresAt: new Date(now.getTime() + this.flags.quoteTtlMs).toISOString(),
      createdAt: now.toISOString(),
    };
    const view: QuoteView = {
      quoteId: row.id,
      pairId: market.pairId,
      symbol: market.symbol,
      chainId: market.chainId,
      side,
      amountIn: formatUnits(amountIn, inDecimals),
      amountInRaw: row.amountIn,
      expectedOut: formatUnits(expected, outDecimals),
      expectedOutRaw: row.expectedOut,
      minOut: formatUnits(minOut, outDecimals),
      minOutRaw: row.minOut,
      price: formatUsd(exec),
      fee: formatUnits(BigInt(row.fee), inDecimals),
      feeAsset,
      slippageBps,
      priceImpactBps: impact,
      route,
      expiresAt: row.expiresAt,
      venue: market.venue,
      fixtureLabel: market.fixtureLabel,
    };
    return { row, view };
  }

  private executionPrice(market: MarketRow, side: "BUY" | "SELL", amountIn: bigint, amountOut: bigint): bigint {
    const quotePrice = BigInt(market.quotePriceUsdMicro);
    const baseScale = 10n ** BigInt(market.baseDecimals);
    const quoteScale = 10n ** BigInt(market.quoteDecimals);
    if (side === "BUY") {
      if (amountOut === 0n) return 0n;
      return (amountIn * baseScale * quotePrice) / (amountOut * quoteScale);
    }
    if (amountIn === 0n) return 0n;
    return (amountOut * baseScale * quotePrice) / (amountIn * quoteScale);
  }

  private notional(market: MarketRow, side: "BUY" | "SELL", amountIn: bigint): bigint {
    const quotePrice = BigInt(market.quotePriceUsdMicro);
    if (side === "BUY") {
      return (amountIn * quotePrice) / 10n ** BigInt(market.quoteDecimals);
    }
    const price = BigInt(market.priceUsdMicro);
    return (amountIn * price) / 10n ** BigInt(market.baseDecimals);
  }

  private resolveAmountIn(market: MarketRow, side: "BUY" | "SELL", amountIn: string | undefined, notionalUsd: string | undefined): bigint {
    if (side === "BUY" && notionalUsd) {
      return usdToRaw(parseUsd(notionalUsd), market.quoteDecimals, BigInt(market.quotePriceUsdMicro));
    }
    if (!amountIn) throw new TradingError("AMOUNT_REQUIRED", "Provide amountIn or, for a buy, notionalUsd");
    const decimals = side === "BUY" ? market.quoteDecimals : market.baseDecimals;
    return parseUnits(amountIn, decimals);
  }

  private requireBook(pairId: string): MarketRow {
    const market = this.store.getMarket(pairId);
    if (!market) throw new TradingError("MARKET_NOT_ON_VENUE", "Market is not on the local test venue book", 404);
    if (market.chainId !== ROBINHOOD_TESTNET_CHAIN_ID) {
      throw new TradingError("VENUE_CHAIN_MISMATCH", "Test venue markets must use Robinhood Chain testnet 46630");
    }
    return market;
  }

  private requireQuote(id: string) {
    const quote = this.store.getQuote(id);
    if (!quote) throw new TradingError("QUOTE_NOT_FOUND", "Quote not found", 404);
    return quote;
  }

  private requireAgent(id: string): AgentRow {
    const agent = this.store.getAgent(id);
    if (!agent) throw new TradingError("AGENT_NOT_FOUND", "Agent not found", 404);
    return agent;
  }

  private assertTradable(market: MarketRow): void {
    if (market.status === "PAUSED" || market.status === "DEPRECATED") {
      throw new TradingError("MARKET_HALTED", `Market is ${market.status}`);
    }
  }

  private assertBps(value: number): void {
    if (!Number.isInteger(value) || value < 0 || value > 3_000) {
      throw new TradingError("SLIPPAGE_INVALID", "Slippage bps must be an integer from 0 to 3000");
    }
  }

  private audit(actor: string, action: string, entityId: string, detail: unknown): void {
    this.store.appendAudit({
      actor,
      action,
      entityType: action.split(".")[0] || "trading",
      entityId,
      detail,
      createdAt: this.now(),
    });
  }

  private viewOrder(order: OrderRow, duplicate: boolean): OrderView {
    const market = this.store.getMarket(order.pairId);
    const decimals = order.side === "BUY" ? market?.quoteDecimals ?? 6 : market?.baseDecimals ?? 18;
    const outDecimals = order.side === "BUY" ? market?.baseDecimals ?? 18 : market?.quoteDecimals ?? 6;
    return {
      id: order.id,
      mode: order.mode,
      pairId: order.pairId,
      side: order.side,
      status: order.status,
      wallet: order.wallet,
      agentId: order.agentId,
      quoteId: order.quoteId,
      proposalId: order.proposalId,
      amountIn: formatUnits(BigInt(order.amountIn), decimals),
      amountOut: order.amountOut ? formatUnits(BigInt(order.amountOut), outDecimals) : null,
      minOut: formatUnits(BigInt(order.minOut), outDecimals),
      fee: order.fee ? formatUnits(BigInt(order.fee), decimals) : null,
      slippageBps: order.slippageBps,
      notionalUsd: formatUsd(BigInt(order.notionalUsdMicro)),
      idempotencyKey: order.idempotencyKey,
      skipReason: order.skipReason,
      txRef: order.txRef,
      evidence: order.evidenceJson ? JSON.parse(order.evidenceJson) : null,
      duplicate,
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
    };
  }

  private viewAgent(agent: AgentRow) {
    return {
      id: agent.id,
      owner: agent.owner,
      name: agent.name,
      status: agent.status,
      cycle: agent.cycle,
      strategy: agent.strategy,
      createdAt: agent.createdAt,
    };
  }
}

type QuoteRowInsert = {
  id: string;
  pairId: string;
  side: "BUY" | "SELL";
  amountIn: string;
  expectedOut: string;
  minOut: string;
  fee: string;
  feeAsset: string;
  priceUsdMicro: string;
  slippageBps: number;
  priceImpactBps: number;
  routeJson: string;
  expiresAt: string;
  createdAt: string;
};
