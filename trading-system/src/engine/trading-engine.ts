import { randomUUID } from "node:crypto";
import { addressFromPrivateKey, assertRecoveredSigner, personalSign } from "../adapters/wallet/signature.ts";
import type { DiscoveryClient } from "../adapters/discovery/types.ts";
import type { EvidenceBundle, EvidenceClient } from "../adapters/evidence/types.ts";
import type { ExecutionVenue } from "../adapters/venue/types.ts";
import type { FillReceipt } from "../adapters/venue/types.ts";
import { liveAutonomousGate, type ExecutionFlags } from "../config.ts";
import { isUniqueConstraint, TradingError } from "../domain/errors.ts";
import { delegationMessage, orderIntentMessage, revocationMessage, type DelegationIntent } from "../domain/messages.ts";
import { FIXTURE_DISCOVERY, FIXTURE_EVENTS, ROBINHOOD_TESTNET_CHAIN_ID } from "../domain/robinhood.ts";
import { parseStrategy, type GroupResult, type StrategyEvent } from "../domain/strategy.ts";
import { formatUnits, formatUsd, parseUnits, parseUsd, spotPriceUsdMicro, usdToRaw } from "../domain/units.ts";
import type { AgentRow, MarketRow, OrderRow, PermissionRow, QuoteRow, Store } from "../db/store.ts";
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

  clockMs(): number {
    return this.clock().getTime();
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
      rationale: analysis.evidence.signals.map((signal) => signal.summary).join(" "),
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
    this.haltOpenAutonomousOrders(agentId, "PERMISSION_REVOKED: delegation was revoked before submission", false);
    return this.store.getPermission(agentId) as PermissionRow;
  }

  pauseAgent(agentId: string, owner: string) {
    const agent = this.requireAgent(agentId);
    if (agent.owner !== owner.toLowerCase()) throw new TradingError("OWNER_MISMATCH", "Owner does not match the agent");
    if (agent.status === "paused") return this.agentDetail(agentId);
    if (agent.status !== "active") throw new TradingError("AGENT_NOT_PAUSABLE", `Agent is ${agent.status} and cannot be paused`);
    const now = this.now();
    this.store.setAgentStatus(agentId, "paused", now);
    this.haltOpenAutonomousOrders(agentId, "AGENT_PAUSED: agent was paused before submission", true);
    this.audit(agent.owner, "agent.paused", agentId, { beforeSubmission: true });
    return this.agentDetail(agentId);
  }

  resumeAgent(agentId: string, owner: string) {
    const agent = this.requireAgent(agentId);
    if (agent.owner !== owner.toLowerCase()) throw new TradingError("OWNER_MISMATCH", "Owner does not match the agent");
    if (agent.status === "active") return this.agentDetail(agentId);
    if (agent.status !== "paused") throw new TradingError("AGENT_NOT_RESUMABLE", `Agent is ${agent.status} and cannot be resumed`);
    this.store.setAgentStatus(agentId, "active", this.now());
    this.audit(agent.owner, "agent.resumed", agentId, {});
    return this.agentDetail(agentId);
  }

  paperIdentity(): { address: string; keyLabel: string; paper: true; note: string } {
    return {
      address: addressFromPrivateKey(this.flags.paperSignerKey),
      keyLabel: "anvil-dev-account-0",
      paper: true,
      note: "Paper wallet only. The Anvil dev key signs after you review an intent. It cannot broadcast a live transaction.",
    };
  }

  paperSign(message: string): { address: string; signature: string; paper: true; keyLabel: string; note: string } {
    if (this.flags.executionMode !== "paper") {
      throw new TradingError("PAPER_SIGNER_DISABLED", "The paper signer is disabled while execution mode is live", 403);
    }
    if (!message.trim()) throw new TradingError("MESSAGE_REQUIRED", "The intent message to sign is required");
    const address = addressFromPrivateKey(this.flags.paperSignerKey);
    const signature = personalSign(message, this.flags.paperSignerKey);
    this.audit(address, "paper.signed", address, { bytes: message.length, paper: true, autoExecute: false });
    return {
      address,
      signature,
      paper: true,
      keyLabel: "anvil-dev-account-0",
      note: "Paper signature only. Review the message, then submit the signed intent as a separate step. Nothing was executed.",
    };
  }

  describeQuote(quoteId: string): QuoteView & { expired: boolean } {
    const quote = this.requireQuote(quoteId);
    const market = this.requireBook(quote.pairId);
    return { ...this.quoteViewFromRow(quote, market), expired: Date.parse(quote.expiresAt) <= this.clock().getTime() };
  }

  refreshQuote(quoteId: string): QuoteView {
    const quote = this.requireQuote(quoteId);
    const market = this.requireBook(quote.pairId);
    const decimals = quote.side === "BUY" ? market.quoteDecimals : market.baseDecimals;
    const fresh = this.requestQuote({
      pairId: quote.pairId,
      side: quote.side,
      amountIn: formatUnits(BigInt(quote.amountIn), decimals),
      slippageBps: quote.slippageBps,
    });
    this.audit("quote", "quote.refreshed", fresh.quoteId, { previousQuoteId: quote.id, autoExecute: false });
    return fresh;
  }

  refreshProposal(proposalId: string) {
    const proposal = this.store.getProposal(proposalId);
    if (!proposal) throw new TradingError("PROPOSAL_NOT_FOUND", "Copilot proposal not found", 404);
    if (proposal.status !== "PROPOSED") throw new TradingError("PROPOSAL_CLOSED", "Only an open proposal can take a fresh quote");
    const previousQuoteId = proposal.quoteId;
    const quote = this.refreshQuote(previousQuoteId);
    this.store.setProposalQuote(proposal.id, quote.quoteId, this.now());
    this.audit(proposal.id, "copilot.quote_refreshed", proposal.id, { previousQuoteId, quoteId: quote.quoteId, autoExecute: false });
    return this.proposalView(proposal.id, { refreshed: true, previousQuoteId });
  }

  proposalView(proposalId: string, extra: Record<string, unknown> = {}) {
    const proposal = this.store.getProposal(proposalId);
    if (!proposal) throw new TradingError("PROPOSAL_NOT_FOUND", "Copilot proposal not found", 404);
    const evidence = JSON.parse(proposal.evidenceJson) as EvidenceBundle;
    return {
      proposalId: proposal.id,
      status: proposal.status,
      autoExecute: false,
      orderId: proposal.orderId,
      quote: this.describeQuote(proposal.quoteId),
      evidence,
      rationale: evidence.signals.map((signal) => signal.summary).join(" "),
      ...extra,
    };
  }

  /** Demo-only. Marks a quote expired so the terminal can require a fresh review. Does not submit. */
  expireQuoteForDemo(quoteId: string): QuoteView & { expired: boolean; demo: true } {
    this.requireQuote(quoteId);
    const expiresAt = new Date(this.clock().getTime() - 1000).toISOString();
    this.store.expireQuote(quoteId, expiresAt);
    this.audit("demo", "demo.quote_expired", quoteId, { demo: true, fixture: true, autoExecute: false });
    return { ...this.describeQuote(quoteId), demo: true };
  }

  replayDemo(input: {
    pairId: string;
    event?: { kind: StrategyEvent["kind"]; payload?: Record<string, unknown>; verified?: boolean };
    tick?: { priceUsd?: string; change24hPercent?: string; volume24hUsd?: string; liquidityUsd?: string; volume15mUsd?: string; volumePrev15mUsd?: string };
    stale?: boolean;
  }) {
    const market = this.requireBook(input.pairId);
    const allowed = new Set(["verified_listing", "kol_post", "confirmed_wallet_sale"]);
    let event: StrategyEvent | null = null;
    if (input.event) {
      if (!allowed.has(input.event.kind)) throw new TradingError("EVENT_KIND_INVALID", "Demo replay supports verified_listing, kol_post, and confirmed_wallet_sale");
      event = this.ingestEvent({
        kind: input.event.kind,
        pairId: market.pairId,
        verified: input.event.verified !== false,
        payload: {
          ...(input.event.payload ?? {}),
          demo: true,
          note: "Demo event replay. Fixture inbox, not a live listing, social, or wallet feed.",
        },
        sourceLabel: `fixture:${FIXTURE_EVENTS}`,
      });
    }
    let tick: ReturnType<TradingEngine["applyMarketTick"]> | null = null;
    if (input.tick && Object.values(input.tick).some((value) => value !== undefined && value !== "")) {
      tick = this.applyMarketTick(market.pairId, input.tick);
    }
    let staleAt: string | null = null;
    if (input.stale) {
      staleAt = new Date(this.clock().getTime() - this.flags.marketMaxAgeMs - 60_000).toISOString();
      this.store.markObserved(market.pairId, staleAt);
      this.audit("demo", "demo.market_stale", market.pairId, { demo: true, observedAt: staleAt, fixture: true });
    }
    if (!event && !tick && !input.stale) throw new TradingError("REPLAY_EMPTY", "Provide a demo event, a market tick, or both");
    return {
      demo: true,
      fixtureLabel: FIXTURE_DISCOVERY,
      eventFixture: `fixture:${FIXTURE_EVENTS}`,
      note: "Demo replay writes labeled fixtures into the local book. It does not contact a live feed.",
      event,
      tick,
      staleAt,
    };
  }

  listOrders(filter: { wallet?: string; agentId?: string; mode?: string } = {}) {
    return this.store.listOrders(filter).map((order) => this.viewOrder(order, false));
  }

  listAgents(owner?: string) {
    return this.store.listAgents(owner).map((agent) => this.agentSummary(agent));
  }

  agentDetail(agentId: string) {
    const agent = this.requireAgent(agentId);
    const permission = this.store.getPermission(agent.id);
    return {
      agent: this.viewAgent(agent),
      permission: permission ? this.viewPermission(permission) : null,
      orders: this.store.listOrders({ agentId }).map((order) => this.viewOrder(order, false)),
      evaluations: this.store.listEvaluations(agentId),
    };
  }

  balances(wallet: string) {
    const markets = this.store.listMarkets();
    const tokens = new Map<string, { symbol: string; decimals: number }>();
    for (const market of markets) {
      tokens.set(market.baseAddress, { symbol: market.baseSymbol, decimals: market.baseDecimals });
      tokens.set(market.quoteAddress, { symbol: market.quoteSymbol, decimals: market.quoteDecimals });
    }
    return this.store.listBalances(wallet).map((row) => {
      const token = tokens.get(row.token);
      return {
        token: row.token,
        symbol: token?.symbol ?? "TOKEN",
        amount: formatUnits(BigInt(row.amount), token?.decimals ?? 18),
      };
    });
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
    if (agent.status !== "active" && agent.status !== "paused") return { action: "idle", agentId, reason: agent.status };
    const markets = agent.strategy.watch.markets.map((item) => item.toLowerCase());
    for (const pairId of markets) {
      const position = this.store.getOpenPosition(agent.id, pairId);
      if (!position) continue;
      const result = await this.evaluateMarket(agent, pairId, position);
      if (result.action !== "hold") return result;
    }
    for (const pairId of markets) {
      if (this.store.getOpenPosition(agent.id, pairId)) continue;
      const result = await this.evaluateMarket(agent, pairId, null);
      if (result.action !== "hold") return result;
    }
    return { action: "hold", agentId };
  }

  private async evaluateMarket(
    agent: AgentRow,
    pairId: string,
    position: { id: string; quantity: string; avgEntryUsdMicro: string } | null,
  ): Promise<TickResult> {
    const strategy = agent.strategy;
    const discovered = await this.discovery.getMarket(pairId);
    const book = this.store.getMarket(pairId);
    if (!discovered || !discovered.priceUsd || !book) return { action: "hold", agentId: agent.id, reason: "market_unavailable" };
    if (book.chainId !== ROBINHOOD_TESTNET_CHAIN_ID) {
      return this.blockData(agent, pairId, "MAINNET_DISABLED", "Mainnet execution is disabled. Robinhood testnet 46630 is the only chain.", "entry");
    }
    const observedAt = Date.parse(book.updatedAt);
    if (!Number.isFinite(observedAt) || this.clock().getTime() - observedAt > this.flags.marketMaxAgeMs) {
      return this.blockData(
        agent,
        pairId,
        "STALE_MARKET_DATA",
        `Market data observed at ${book.updatedAt} is older than ${this.flags.marketMaxAgeMs}ms. No new order was submitted.`,
        position ? "exit" : "entry",
      );
    }
    const chart = await this.discovery.getChart(pairId);
    const snapshot = {
      pairId,
      priceUsdMicro: parseUsd(discovered.priceUsd),
      change24hBps: Math.round((discovered.change24h ?? 0) * 100),
      volume24hUsdMicro: parseUsd(discovered.volume24hUsd ?? "0"),
      liquidityUsdMicro: parseUsd(discovered.liquidityUsd ?? "0"),
      volume15mUsdMicro: BigInt(book.volume15mUsdMicro || "0"),
      volumePrev15mUsdMicro: BigInt(book.volumePrev15mUsdMicro || "0"),
      observedAt: book.updatedAt,
      closesUsdMicro: chart.map((candle) => parseUsd(candle.c || "0")),
      position: position
        ? { id: position.id, quantity: BigInt(position.quantity), avgEntryUsdMicro: BigInt(position.avgEntryUsdMicro) }
        : null,
      events: this.store.listEvents(pairId),
    };
    const legs = strategy.exits?.length
      ? strategy.exits
      : [{ id: "exit", when: strategy.exit.when, order: strategy.exit.order }];
    const entryResult = evaluateGroup(strategy.entry.when, snapshot);
    const exitResult = evaluateGroup(strategy.exit.when, snapshot);
    const inputs = evaluationInputs(snapshot, discovered, entryResult, exitResult);
    if (snapshot.position) {
      for (const leg of legs) {
        const legResult = evaluateGroup(leg.when, snapshot);
        if (!legResult.ok) continue;
        const existingKey = this.exitIdempotencyKey(agent, snapshot.position.id, leg.id, Boolean(strategy.exits?.length));
        const existing = this.store.getOrderByIdempotency(existingKey);
        if (existing && existing.status !== "SUBMITTING") continue;
        if (agent.status === "paused") return this.blockPaused(agent, "exit", legResult.fired, snapshot.position.quantity, inputs);
        return this.executeAutonomous(agent, "exit", pairId, legResult.fired, snapshot.position, inputs, leg);
      }
    } else if (entryResult.ok) {
      if (agent.status === "paused") return this.blockPaused(agent, "entry", entryResult.fired, null, inputs);
      return this.executeAutonomous(agent, "entry", pairId, entryResult.fired, null, inputs);
    }
    const fingerprint = `hold:${pairId}:${snapshot.priceUsdMicro}:${snapshot.volume15mUsdMicro}:${snapshot.events.map((event) => event.id).join(",")}:${snapshot.position?.id ?? "flat"}`;
    this.noteEvaluation({
      agentId: agent.id,
      decision: "hold",
      reason: snapshot.volumePrev15mUsdMicro <= 0n ? "conditions_not_met:15m_volume_missing" : "conditions_not_met",
      intent: snapshot.position ? "exit" : "entry",
      fingerprint,
      inputs,
      orderId: null,
    });
    return { action: "hold", agentId: agent.id };
  }

  async tickAll(): Promise<TickResult[]> {
    const results: TickResult[] = [];
    for (const agent of this.store.listEvaluableAgents()) {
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

  async attemptLiveAutonomous(agentId: string): Promise<never> {
    const gate = liveAutonomousGate(this.flags);
    if (!gate.ok) {
      this.audit("live-gate", "live_gate.rejected", agentId, { unmet: gate.unmet, code: gate.code });
      throw new TradingError(gate.code, `Live autonomous execution rejected: ${gate.unmet.join("; ")}`, 403, { unmet: gate.unmet });
    }
    const { verifyScopedDelegation } = await import("../adapters/delegation/onchain.ts");
    const verdict = await verifyScopedDelegation({
      registry: this.flags.delegationRegistry,
      owner: this.requireAgent(agentId).owner,
      agentId,
    });
    this.audit("live-gate", verdict.ok ? "live_gate.delegation_matched" : "live_gate.delegation_rejected", agentId, verdict);
    if (!verdict.ok) {
      throw new TradingError(verdict.code, `${verdict.message} No transaction was submitted.`, 409, { registry: this.flags.delegationRegistry });
    }
    throw new TradingError(
      "LIVE_BROADCAST_UNAVAILABLE",
      "On-chain scoped delegation matched, but this process has no live signer and will not broadcast. No transaction was submitted.",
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
    pairId: string,
    fired: { key: string; type: string; detail: string }[],
    position: { id: string; quantity: bigint; avgEntryUsdMicro: bigint } | null,
    inputs: unknown,
    leg?: { id: string; order: { side: "SELL"; size: "full" | "half" | "remainder"; slippageBps: number } },
  ): TickResult {
    const strategy = agent.strategy;
    const spec = intent === "entry" ? strategy.entry.order : (leg?.order ?? strategy.exit.order);
    const market = this.requireBook(pairId);
    const permission = this.store.getPermission(agent.id);
    const side = spec.side;
    const size = intent === "exit" ? (leg?.order.size ?? strategy.exit.order.size) : "full";
    let amountIn = intent === "entry"
      ? this.resolveAmountIn(market, "BUY", undefined, strategy.entry.order.notionalUsd)
      : position?.quantity ?? 0n;
    if (intent === "exit" && size === "half") amountIn = amountIn / 2n;
    const notional = this.notional(market, side, amountIn);
    const revision = permission?.revision ?? 0;
    const fingerprint = signalFingerprint(fired);
    const key = intent === "entry"
      ? `auto:${agent.id}:entry:${market.pairId}:c${agent.cycle}:r${revision}:${fingerprint}`
      : this.exitIdempotencyKey(agent, position?.id ?? "none", leg?.id ?? "exit", Boolean(strategy.exits?.length));
    const existing = this.store.getOrderByIdempotency(key);
    if (existing) {
      const order = this.finishExisting(existing);
      this.noteEvaluation({
        agentId: agent.id,
        decision: order.status === "SETTLED" ? intent : order.status.toLowerCase(),
        reason: order.skipReason ?? (order.status === "SETTLED" ? "SETTLED" : order.status),
        intent,
        fingerprint,
        inputs,
        orderId: order.id,
      });
      return { action: existing.status === "SUBMITTING" ? "resume" : "duplicate", agentId: agent.id, order };
    }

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
      const reason = `${decision.code}: ${decision.message}`;
      const order = this.terminalOrder({
        agent,
        market,
        side,
        amountIn,
        minOut: 0n,
        notional,
        key,
        status: decision.disposition,
        reason,
        evidence: attachment,
        slippageBps: spec.slippageBps,
      });
      this.noteEvaluation({
        agentId: agent.id,
        decision: decision.disposition.toLowerCase(),
        reason,
        intent,
        fingerprint,
        inputs,
        orderId: order.id,
      });
      return { action: decision.disposition.toLowerCase(), agentId: agent.id, reason: decision.code, order };
    }

    if (intent === "exit" && amountIn <= 0n) {
      const reason = "SIZE_TOO_SMALL: the exit size rounds to zero, so no order was submitted";
      const order = this.terminalOrder({
        agent,
        market,
        side,
        amountIn,
        minOut: 0n,
        notional,
        key,
        status: "SKIPPED",
        reason,
        evidence: attachment,
        slippageBps: spec.slippageBps,
      });
      this.noteEvaluation({ agentId: agent.id, decision: "skipped", reason, intent, fingerprint, inputs, orderId: order.id });
      return { action: "skipped", agentId: agent.id, reason: "SIZE_TOO_SMALL", order };
    }

    const tokenIn = side === "BUY" ? market.quoteAddress : market.baseAddress;
    if (this.store.getBalance(agent.owner, tokenIn) < amountIn) {
      const reason = "INSUFFICIENT_BALANCE: paper ledger cannot fund the order";
      const order = this.terminalOrder({
        agent,
        market,
        side,
        amountIn,
        minOut: 0n,
        notional,
        key,
        status: "SKIPPED",
        reason,
        evidence: attachment,
        slippageBps: spec.slippageBps,
      });
      this.noteEvaluation({ agentId: agent.id, decision: "skipped", reason, intent, fingerprint, inputs, orderId: order.id });
      return { action: "skipped", agentId: agent.id, reason: "INSUFFICIENT_BALANCE", order };
    }

    const quote = this.price(market, side, amountIn, spec.slippageBps);
    this.store.insertQuote(quote.row);
    if (quote.row.priceImpactBps > (permission?.maxSlippageBps ?? spec.slippageBps)) {
      const reason = "SLIPPAGE_EXCEEDED: pool impact is above the delegation max";
      const order = this.terminalOrder({
        agent,
        market,
        side,
        amountIn,
        minOut: BigInt(quote.row.minOut),
        notional,
        key,
        status: "SKIPPED",
        reason,
        evidence: attachment,
        slippageBps: spec.slippageBps,
        quoteId: quote.row.id,
      });
      this.noteEvaluation({ agentId: agent.id, decision: "skipped", reason, intent, fingerprint, inputs, orderId: order.id });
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
      const finished = this.finishExisting(raced);
      this.noteEvaluation({
        agentId: agent.id,
        decision: finished.status === "SETTLED" ? intent : finished.status.toLowerCase(),
        reason: finished.skipReason ?? finished.status,
        intent,
        fingerprint,
        inputs,
        orderId: finished.id,
      });
      return { action: "duplicate", agentId: agent.id, order: finished };
    }
    const finished = this.finishExisting(order);
    this.noteEvaluation({
      agentId: agent.id,
      decision: finished.status === "SETTLED" ? intent : finished.status.toLowerCase(),
      reason: finished.skipReason ?? (finished.status === "SETTLED" ? "SETTLED" : finished.status),
      intent,
      fingerprint,
      inputs,
      orderId: finished.id,
    });
    return { action: intent, agentId: agent.id, order: finished };
  }

  private finishExisting(order: OrderRow): OrderView {
    const current = this.store.getOrder(order.id) ?? order;
    if (current.status === "SETTLED" || current.status === "SKIPPED" || current.status === "BLOCKED" || current.status === "REJECTED") {
      return this.viewOrder(current, true);
    }
    const halted = this.haltBeforeSubmit(current);
    if (halted) return halted;
    const receipt = this.venue.getReceipt(current.idempotencyKey) ?? this.venue.submit({
      idempotencyKey: current.idempotencyKey,
      orderId: current.id,
      pairId: current.pairId,
      side: current.side,
      wallet: current.wallet,
      amountIn: BigInt(current.amountIn),
      minOut: BigInt(current.minOut),
    });
    return this.settle(current, receipt);
  }

  /** Autonomous orders that are still SUBMITTING do not reach the venue after pause or revoke. */
  private haltBeforeSubmit(order: OrderRow): OrderView | null {
    if (order.mode !== "autonomous" || !order.agentId || order.status !== "SUBMITTING") return null;
    if (this.venue.getReceipt(order.idempotencyKey)) return null;
    const agent = this.store.getAgent(order.agentId);
    if (!agent) return null;
    const permission = this.store.getPermission(agent.id);
    let reason: string | null = null;
    if (agent.status === "paused") reason = "AGENT_PAUSED: agent was paused before submission";
    else if (permission?.revokedAt) reason = "PERMISSION_REVOKED: delegation was revoked before submission";
    if (!reason) return null;
    const updatedAt = this.now();
    const releaseKey = agent.status === "paused";
    this.store.transaction(() => {
      this.store.updateOrder(order.id, { status: "BLOCKED", skipReason: reason, updatedAt });
      if (releaseKey) this.store.rewriteIdempotencyKey(order.id, `${order.idempotencyKey}:halted:${updatedAt}`);
      this.store.appendOrderEvent(order.id, "BLOCKED", { reason, beforeSubmission: true }, updatedAt);
    });
    this.audit(order.wallet, "order.blocked", order.id, { reason, beforeSubmission: true });
    return this.viewOrder(this.store.getOrder(order.id) as OrderRow, false);
  }

  private haltOpenAutonomousOrders(agentId: string, reason: string, releaseKey: boolean): void {
    const updatedAt = this.now();
    for (const order of this.store.listOrders({ agentId })) {
      if (order.mode !== "autonomous" || order.status !== "SUBMITTING") continue;
      if (this.venue.getReceipt(order.idempotencyKey)) continue;
      this.store.transaction(() => {
        this.store.updateOrder(order.id, { status: "BLOCKED", skipReason: reason, updatedAt });
        if (releaseKey) this.store.rewriteIdempotencyKey(order.id, `${order.idempotencyKey}:halted:${updatedAt}`);
        this.store.appendOrderEvent(order.id, "BLOCKED", { reason, beforeSubmission: true }, updatedAt);
      });
      this.audit(order.wallet, "order.blocked", order.id, { reason, beforeSubmission: true });
    }
  }

  private blockPaused(
    agent: AgentRow,
    intent: "entry" | "exit",
    fired: { key: string; type: string; detail: string }[],
    exitQuantity: bigint | null,
    inputs: unknown,
  ): TickResult {
    const strategy = agent.strategy;
    const spec = intent === "entry" ? strategy.entry.order : strategy.exit.order;
    const market = this.requireBook(strategy.watch.markets[0]);
    const permission = this.store.getPermission(agent.id);
    const side = spec.side;
    const amountIn = intent === "entry" ? this.resolveAmountIn(market, "BUY", undefined, strategy.entry.order.notionalUsd) : exitQuantity ?? 0n;
    const fingerprint = signalFingerprint(fired);
    const key = `auto:${agent.id}:blocked:paused:${intent}:c${agent.cycle}:r${permission?.revision ?? 0}:${fingerprint}`;
    const reason = "AGENT_PAUSED: agent is paused; order was not submitted";
    const existing = this.store.getOrderByIdempotency(key);
    const order = existing
      ? this.viewOrder(existing, true)
      : this.terminalOrder({
          agent,
          market,
          side,
          amountIn,
          minOut: 0n,
          notional: this.notional(market, side, amountIn),
          key,
          status: "BLOCKED",
          reason,
          evidence: { source: "strategy", intent, fired, paused: true, submitted: false, discoveryFixture: this.discovery.fixtureLabel },
          slippageBps: spec.slippageBps,
        });
    this.noteEvaluation({
      agentId: agent.id,
      decision: "blocked",
      reason,
      intent,
      fingerprint: `paused:${fingerprint}`,
      inputs,
      orderId: order.id,
    });
    return { action: existing ? "duplicate" : "blocked", agentId: agent.id, reason: "AGENT_PAUSED", order };
  }

  private blockData(agent: AgentRow, pairId: string, code: string, message: string, intent: "entry" | "exit"): TickResult {
    const market = this.store.getMarket(pairId);
    if (!market) return { action: "hold", agentId: agent.id, reason: "market_unavailable" };
    const permission = this.store.getPermission(agent.id);
    const key = `auto:${agent.id}:data:${code}:${pairId}:r${permission?.revision ?? 0}`;
    const existing = this.store.getOrderByIdempotency(key);
    const reason = `${code}: ${message}`;
    const order = existing
      ? this.viewOrder(existing, true)
      : this.terminalOrder({
          agent,
          market,
          side: intent === "exit" ? "SELL" : "BUY",
          amountIn: 0n,
          minOut: 0n,
          notional: 0n,
          key,
          status: "BLOCKED",
          reason,
          evidence: { source: "market-data", code, observedAt: market.updatedAt, fixtureLabel: market.fixtureLabel, submitted: false },
          slippageBps: 0,
        });
    this.noteEvaluation({
      agentId: agent.id,
      decision: "blocked",
      reason,
      intent,
      fingerprint: `${code}:${market.updatedAt}`,
      inputs: { pairId, observedAt: market.updatedAt, fixtureLabel: market.fixtureLabel, code },
      orderId: order.id,
    });
    return { action: existing ? "duplicate" : "blocked", agentId: agent.id, reason: code, order };
  }

  private exitIdempotencyKey(agent: AgentRow, positionId: string, legId: string, multi: boolean): string {
    const revision = this.store.getPermission(agent.id)?.revision ?? 0;
    if (!multi) return `auto:${agent.id}:exit:pos:${positionId}:r${revision}`;
    return `auto:${agent.id}:exit:${legId}:pos:${positionId}:r${revision}`;
  }

  private applyMarketTick(
    pairId: string,
    tick: { priceUsd?: string; change24hPercent?: string; volume24hUsd?: string; liquidityUsd?: string; volume15mUsd?: string; volumePrev15mUsd?: string },
  ): { fixtureLabel: string; priceUsd: string; change24hBps: number; volume24hUsd: string; liquidityUsd: string; updatedAt: string } {
    const market = this.requireBook(pairId);
    let priceUsdMicro = BigInt(market.priceUsdMicro);
    if (tick.priceUsd) priceUsdMicro = parseUsd(tick.priceUsd);
    const change24hBps = tick.change24hPercent !== undefined && tick.change24hPercent !== "" ? signedPercentToBps(tick.change24hPercent) : market.change24hBps;
    let volume = BigInt(market.volume24hUsdMicro);
    if (tick.volume24hUsd) volume = parseUsd(tick.volume24hUsd);
    let liquidity = BigInt(market.liquidityUsdMicro);
    let reserveQuote = BigInt(market.reserveQuote);
    if (tick.priceUsd) {
      const quoteScale = 10n ** BigInt(market.quoteDecimals);
      const baseScale = 10n ** BigInt(market.baseDecimals);
      const quotePrice = BigInt(market.quotePriceUsdMicro);
      if (quotePrice <= 0n) throw new TradingError("PRICE_INVALID", "Quote token price must be positive");
      reserveQuote = (priceUsdMicro * BigInt(market.reserveBase) * quoteScale) / (baseScale * quotePrice);
      if (!tick.liquidityUsd) liquidity = (reserveQuote * 2n * quotePrice) / quoteScale;
    }
    if (tick.liquidityUsd) liquidity = parseUsd(tick.liquidityUsd);
    const updatedAt = this.now();
    this.store.updateMarketTick(market.pairId, {
      reserveQuote: reserveQuote.toString(),
      priceUsdMicro: priceUsdMicro.toString(),
      volume24hUsdMicro: volume.toString(),
      liquidityUsdMicro: liquidity.toString(),
      change24hBps,
      updatedAt,
    });
    if (tick.volume15mUsd || tick.volumePrev15mUsd) {
      const fresh = this.requireBook(pairId);
      this.store.setVolumeWindow(
        pairId,
        tick.volume15mUsd ? parseUsd(tick.volume15mUsd).toString() : fresh.volume15mUsdMicro,
        tick.volumePrev15mUsd ? parseUsd(tick.volumePrev15mUsd).toString() : fresh.volumePrev15mUsdMicro,
      );
    }
    this.store.insertCandle({
      pairId: market.pairId,
      t: updatedAt,
      closeUsdMicro: priceUsdMicro.toString(),
      volumeUsdMicro: tick.volume15mUsd ? parseUsd(tick.volume15mUsd).toString() : volume.toString(),
      liquidityUsdMicro: liquidity.toString(),
    });
    this.audit("demo", "demo.market_tick", market.pairId, {
      demo: true,
      fixtureLabel: market.fixtureLabel ?? FIXTURE_DISCOVERY,
      priceUsd: formatUsd(priceUsdMicro),
    });
    return {
      fixtureLabel: market.fixtureLabel ?? FIXTURE_DISCOVERY,
      priceUsd: formatUsd(priceUsdMicro),
      change24hBps,
      volume24hUsd: formatUsd(volume),
      liquidityUsd: formatUsd(liquidity),
      updatedAt,
    };
  }

  private noteEvaluation(input: {
    agentId: string;
    decision: string;
    reason: string | null;
    intent: string | null;
    fingerprint: string;
    inputs: unknown;
    orderId: string | null;
  }): void {
    const latest = this.store.latestEvaluation(input.agentId);
    if (
      latest &&
      latest.decision === input.decision &&
      (latest.reason ?? null) === (input.reason ?? null) &&
      latest.fingerprint === input.fingerprint &&
      (latest.orderId ?? null) === (input.orderId ?? null)
    ) {
      return;
    }
    this.store.insertEvaluation({
      id: nid("evl"),
      agentId: input.agentId,
      decision: input.decision,
      reason: input.reason,
      intent: input.intent,
      fingerprint: input.fingerprint,
      inputs: input.inputs,
      orderId: input.orderId,
      createdAt: this.now(),
    });
  }

  private quoteViewFromRow(quote: QuoteRow, market: MarketRow): QuoteView {
    const inDecimals = quote.side === "BUY" ? market.quoteDecimals : market.baseDecimals;
    const outDecimals = quote.side === "BUY" ? market.baseDecimals : market.quoteDecimals;
    return {
      quoteId: quote.id,
      pairId: market.pairId,
      symbol: market.symbol,
      chainId: market.chainId,
      side: quote.side,
      amountIn: formatUnits(BigInt(quote.amountIn), inDecimals),
      amountInRaw: quote.amountIn,
      expectedOut: formatUnits(BigInt(quote.expectedOut), outDecimals),
      expectedOutRaw: quote.expectedOut,
      minOut: formatUnits(BigInt(quote.minOut), outDecimals),
      minOutRaw: quote.minOut,
      price: formatUsd(BigInt(quote.priceUsdMicro)),
      fee: formatUnits(BigInt(quote.fee), inDecimals),
      feeAsset: quote.feeAsset,
      slippageBps: quote.slippageBps,
      priceImpactBps: quote.priceImpactBps,
      route: JSON.parse(quote.routeJson),
      expiresAt: quote.expiresAt,
      venue: market.venue,
      fixtureLabel: market.fixtureLabel,
    };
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
          if (position) {
            const remaining = BigInt(position.quantity) - BigInt(fill.amountIn);
            if (remaining > 0n) this.store.reducePosition(position.id, remaining.toString());
            else {
              this.store.closePosition(position.id, updatedAt);
              if (agent?.strategy.run === "once") this.store.setAgentStatus(agent.id, "completed", updatedAt);
              else if (agent) this.store.bumpCycle(agent.id, updatedAt);
            }
          }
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
      updatedAt: agent.updatedAt,
    };
  }

  private agentSummary(agent: AgentRow) {
    const permission = this.store.getPermission(agent.id);
    return {
      ...this.viewAgent(agent),
      permission: permission ? this.viewPermission(permission) : null,
    };
  }

  private viewPermission(permission: PermissionRow) {
    return {
      allowedMarkets: permission.allowedMarkets,
      allowedSides: permission.allowedSides,
      maxNotionalUsd: formatUsd(BigInt(permission.maxNotionalUsdMicro)),
      totalSpendCapUsd: formatUsd(BigInt(permission.totalSpendCapUsdMicro)),
      dailySpendCapUsd: formatUsd(BigInt(permission.dailySpendCapUsdMicro)),
      maxSlippageBps: permission.maxSlippageBps,
      expiresAt: permission.expiresAt,
      revokedAt: permission.revokedAt,
      revision: permission.revision,
      nonce: permission.nonce,
    };
  }
}

function evaluationInputs(
  snapshot: {
    pairId: string;
    priceUsdMicro: bigint;
    change24hBps: number;
    volume24hUsdMicro: bigint;
    liquidityUsdMicro: bigint;
    volume15mUsdMicro?: bigint;
    volumePrev15mUsdMicro?: bigint;
    observedAt?: string | null;
    position: { id: string } | null;
    events: { id: string; kind: string; verified: boolean; sourceLabel: string; payload: Record<string, unknown> }[];
  },
  discovered: { symbol?: string; fixtureLabel?: string | null; dataSource?: string },
  entry: GroupResult,
  exit: GroupResult,
) {
  return {
    pairId: snapshot.pairId,
    symbol: discovered.symbol ?? null,
    priceUsd: formatUsd(snapshot.priceUsdMicro),
    change24hPercent: snapshot.change24hBps / 100,
    volume24hUsd: formatUsd(snapshot.volume24hUsdMicro),
    volume15mUsd: formatUsd(snapshot.volume15mUsdMicro ?? 0n),
    volumePrev15mUsd: formatUsd(snapshot.volumePrev15mUsdMicro ?? 0n),
    observedAt: snapshot.observedAt ?? null,
    liquidityUsd: formatUsd(snapshot.liquidityUsdMicro),
    positionId: snapshot.position?.id ?? null,
    discoveryFixture: discovered.fixtureLabel ?? FIXTURE_DISCOVERY,
    dataSource: discovered.dataSource ?? "fixture",
    events: snapshot.events.map((event) => ({
      id: event.id,
      kind: event.kind,
      verified: event.verified,
      sourceLabel: event.sourceLabel,
      payload: event.payload,
    })),
    entry: { ok: entry.ok, fired: entry.fired },
    exit: { ok: exit.ok, fired: exit.fired },
  };
}

function signedPercentToBps(percent: string): number {
  const value = percent.trim();
  if (!/^-?\d+(\.\d+)?$/.test(value)) throw new TradingError("PERCENT_INVALID", "Percent must be a number");
  const negative = value.startsWith("-");
  const abs = negative ? value.slice(1) : value;
  const [whole, frac = ""] = abs.split(".");
  const fraction = (frac + "00").slice(0, 2);
  const bps = Number(whole) * 100 + Number(fraction);
  return negative ? -bps : bps;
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
