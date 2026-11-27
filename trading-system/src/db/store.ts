import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { migrationsDir } from "../paths.ts";
import type { Strategy } from "../domain/strategy.ts";

export type MarketRow = {
  pairId: string;
  chainId: number;
  symbol: string;
  baseAddress: string;
  baseSymbol: string;
  baseDecimals: number;
  quoteAddress: string;
  quoteSymbol: string;
  quoteDecimals: number;
  quotePriceUsdMicro: string;
  venue: string;
  router: string;
  factory: string;
  dex: string;
  reserveBase: string;
  reserveQuote: string;
  feeBps: number;
  priceUsdMicro: string;
  volume24hUsdMicro: string;
  liquidityUsdMicro: string;
  change24hBps: number;
  volume15mUsdMicro: string;
  volumePrev15mUsdMicro: string;
  status: string;
  sourceLabel: string;
  fixtureLabel: string | null;
  updatedAt: string;
};

export type CandleRow = {
  pairId: string;
  t: string;
  closeUsdMicro: string;
  volumeUsdMicro: string;
  liquidityUsdMicro: string;
};

export type EventRow = {
  id: string;
  kind: string;
  pairId: string;
  verified: boolean;
  payload: Record<string, unknown>;
  observedAt: string;
  sourceLabel: string;
};

export type QuoteRow = {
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

export type ProposalRow = {
  id: string;
  pairId: string;
  side: "BUY" | "SELL";
  notionalUsdMicro: string;
  slippageBps: number;
  quoteId: string;
  evidenceJson: string;
  status: string;
  orderId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AgentRow = {
  id: string;
  owner: string;
  name: string;
  strategy: Strategy;
  status: string;
  cycle: number;
  createdAt: string;
  updatedAt: string;
};

export type PermissionRow = {
  id: string;
  agentId: string;
  owner: string;
  allowedMarkets: string[];
  allowedSides: string[];
  maxNotionalUsdMicro: string;
  totalSpendCapUsdMicro: string;
  dailySpendCapUsdMicro: string;
  maxSlippageBps: number;
  expiresAt: string;
  revokedAt: string | null;
  nonce: string;
  revision: number;
  delegationSignature: string;
  createdAt: string;
  updatedAt: string;
};

export type OrderRow = {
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
  notionalUsdMicro: string;
  idempotencyKey: string;
  signature: string | null;
  evidenceJson: string | null;
  skipReason: string | null;
  txRef: string | null;
  createdAt: string;
  updatedAt: string;
};

export type FillRow = {
  idempotencyKey: string;
  orderId: string;
  pairId: string;
  side: "BUY" | "SELL";
  wallet: string;
  amountIn: string;
  amountOut: string;
  fee: string;
  priceUsdMicro: string;
  txRef: string;
  createdAt: string;
};

export type PositionRow = {
  id: string;
  agentId: string;
  wallet: string;
  pairId: string;
  quantity: string;
  avgEntryUsdMicro: string;
  status: string;
  openedAt: string;
  closedAt: string | null;
};

export type AuditRow = {
  id: number;
  actor: string;
  action: string;
  entityType: string;
  entityId: string;
  detail: unknown;
  createdAt: string;
};

export type ChatSessionRow = {
  id: string;
  mode: string;
  pairId: string | null;
  draftJson: string | null;
  draftHash: string | null;
  pendingJson: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ChatMessageRow = {
  id: string;
  sessionId: string;
  role: string;
  body: string;
  payloadJson: string;
  createdAt: string;
};

export type EvaluationRow = {
  id: string;
  agentId: string;
  decision: string;
  reason: string | null;
  intent: string | null;
  fingerprint: string;
  inputs: unknown;
  orderId: string | null;
  createdAt: string;
};

type SqlRow = Record<string, unknown>;

function text(row: SqlRow, key: string): string {
  return String(row[key]);
}

function nullable(row: SqlRow, key: string): string | null {
  const value = row[key];
  return value === null || value === undefined ? null : String(value);
}

export class Store {
  readonly db: DatabaseSync;

  constructor(filename: string) {
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    this.db = new DatabaseSync(filename);
    this.db.exec("PRAGMA journal_mode = WAL");
    this.db.exec("PRAGMA busy_timeout = 5000");
    this.db.exec("PRAGMA foreign_keys = ON");
  }

  close(): void {
    this.db.close();
  }

  /** Commit a transaction left open by the driver, if one exists. */
  endTransaction(): void {
    try {
      this.db.exec("COMMIT");
    } catch {
      // The connection is already in autocommit mode.
    }
  }

  /** Fold the WAL into the main file so another process sees committed rows. */
  checkpoint(): void {
    try {
      this.db.exec("PRAGMA wal_checkpoint(FULL)");
    } catch {
      // A concurrent reader can delay a checkpoint. The next write tries again.
    }
  }

  migrate(): string[] {
    const applied = new Set(
      this.tableExists("schema_migrations")
        ? (this.db.prepare("SELECT id FROM schema_migrations").all() as SqlRow[]).map((row) => text(row, "id"))
        : [],
    );
    const files = fs
      .readdirSync(migrationsDir)
      .filter((name) => name.endsWith(".sql"))
      .sort();
    const ran: string[] = [];
    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
      this.db.exec(sql);
      this.db.prepare("INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)").run(file, new Date().toISOString());
      ran.push(file);
    }
    return ran;
  }

  transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private tableExists(name: string): boolean {
    const row = this.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) as SqlRow | undefined;
    return Boolean(row);
  }

  insertMarket(row: MarketRow): void {
    this.db
      .prepare(
        `INSERT INTO markets (
          pair_id, chain_id, symbol, base_address, base_symbol, base_decimals, quote_address, quote_symbol,
          quote_decimals, quote_price_usd_micro, venue, router, factory, dex, reserve_base, reserve_quote,
          fee_bps, price_usd_micro, volume_24h_usd_micro, liquidity_usd_micro, change_24h_bps, status,
          source_label, fixture_label, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        row.pairId,
        row.chainId,
        row.symbol,
        row.baseAddress,
        row.baseSymbol,
        row.baseDecimals,
        row.quoteAddress,
        row.quoteSymbol,
        row.quoteDecimals,
        row.quotePriceUsdMicro,
        row.venue,
        row.router,
        row.factory,
        row.dex,
        row.reserveBase,
        row.reserveQuote,
        row.feeBps,
        row.priceUsdMicro,
        row.volume24hUsdMicro,
        row.liquidityUsdMicro,
        row.change24hBps,
        row.status,
        row.sourceLabel,
        row.fixtureLabel,
        row.updatedAt,
      );
  }

  getMarket(pairId: string): MarketRow | null {
    const row = this.db.prepare("SELECT * FROM markets WHERE pair_id = ?").get(pairId.toLowerCase()) as SqlRow | undefined;
    return row ? mapMarket(row) : null;
  }

  listMarkets(): MarketRow[] {
    return (this.db.prepare("SELECT * FROM markets ORDER BY symbol").all() as SqlRow[]).map(mapMarket);
  }

  updateBook(pairId: string, reserveBase: string, reserveQuote: string, priceUsdMicro: string, liquidityUsdMicro: string, updatedAt: string): void {
    this.db
      .prepare(
        `UPDATE markets SET reserve_base = ?, reserve_quote = ?, price_usd_micro = ?, liquidity_usd_micro = ?, updated_at = ? WHERE pair_id = ?`,
      )
      .run(reserveBase, reserveQuote, priceUsdMicro, liquidityUsdMicro, updatedAt, pairId);
  }

  setVolumeWindow(pairId: string, current: string, previous: string): void {
    this.db
      .prepare("UPDATE markets SET volume_15m_usd_micro = ?, volume_prev_15m_usd_micro = ? WHERE pair_id = ?")
      .run(current, previous, pairId.toLowerCase());
  }

  markObserved(pairId: string, observedAt: string): void {
    this.db.prepare("UPDATE markets SET updated_at = ? WHERE pair_id = ?").run(observedAt, pairId.toLowerCase());
  }

  updateMarketTick(
    pairId: string,
    patch: {
      reserveQuote: string;
      priceUsdMicro: string;
      volume24hUsdMicro: string;
      liquidityUsdMicro: string;
      change24hBps: number;
      updatedAt: string;
    },
  ): void {
    this.db
      .prepare(
        `UPDATE markets
         SET reserve_quote = ?, price_usd_micro = ?, volume_24h_usd_micro = ?, liquidity_usd_micro = ?, change_24h_bps = ?, updated_at = ?
         WHERE pair_id = ?`,
      )
      .run(
        patch.reserveQuote,
        patch.priceUsdMicro,
        patch.volume24hUsdMicro,
        patch.liquidityUsdMicro,
        patch.change24hBps,
        patch.updatedAt,
        pairId,
      );
  }

  insertCandle(row: CandleRow): void {
    this.db
      .prepare("INSERT INTO candles (pair_id, t, close_usd_micro, volume_usd_micro, liquidity_usd_micro) VALUES (?, ?, ?, ?, ?)")
      .run(row.pairId, row.t, row.closeUsdMicro, row.volumeUsdMicro, row.liquidityUsdMicro);
  }

  listCandles(pairId: string): CandleRow[] {
    return (this.db.prepare("SELECT * FROM candles WHERE pair_id = ? ORDER BY t").all(pairId) as SqlRow[]).map((row) => ({
      pairId: text(row, "pair_id"),
      t: text(row, "t"),
      closeUsdMicro: text(row, "close_usd_micro"),
      volumeUsdMicro: text(row, "volume_usd_micro"),
      liquidityUsdMicro: text(row, "liquidity_usd_micro"),
    }));
  }

  countCandles(pairId: string): number {
    const row = this.db.prepare("SELECT COUNT(*) AS n FROM candles WHERE pair_id = ?").get(pairId) as SqlRow;
    return Number(row.n);
  }

  insertEvent(row: EventRow): void {
    this.db
      .prepare("INSERT INTO events (id, kind, pair_id, verified, payload_json, observed_at, source_label) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(row.id, row.kind, row.pairId, row.verified ? 1 : 0, JSON.stringify(row.payload), row.observedAt, row.sourceLabel);
  }

  listEvents(pairId: string): EventRow[] {
    return (this.db.prepare("SELECT * FROM events WHERE pair_id = ? ORDER BY observed_at").all(pairId) as SqlRow[]).map((row) => ({
      id: text(row, "id"),
      kind: text(row, "kind"),
      pairId: text(row, "pair_id"),
      verified: Number(row.verified) === 1,
      payload: JSON.parse(text(row, "payload_json")) as Record<string, unknown>,
      observedAt: text(row, "observed_at"),
      sourceLabel: text(row, "source_label"),
    }));
  }

  getBalance(wallet: string, token: string): bigint {
    const row = this.db.prepare("SELECT amount FROM balances WHERE wallet = ? AND token = ?").get(wallet.toLowerCase(), token.toLowerCase()) as
      | SqlRow
      | undefined;
    return row ? BigInt(text(row, "amount")) : 0n;
  }

  setBalance(wallet: string, token: string, amount: bigint): void {
    this.db
      .prepare(
        `INSERT INTO balances (wallet, token, amount) VALUES (?, ?, ?)
         ON CONFLICT(wallet, token) DO UPDATE SET amount = excluded.amount`,
      )
      .run(wallet.toLowerCase(), token.toLowerCase(), amount.toString());
  }

  listBalances(wallet: string): { wallet: string; token: string; amount: string }[] {
    return (this.db.prepare("SELECT wallet, token, amount FROM balances WHERE wallet = ? ORDER BY token").all(wallet.toLowerCase()) as SqlRow[]).map(
      (row) => ({
        wallet: text(row, "wallet"),
        token: text(row, "token"),
        amount: text(row, "amount"),
      }),
    );
  }

  creditIfMissing(wallet: string, token: string, amount: bigint): void {
    this.db
      .prepare("INSERT INTO balances (wallet, token, amount) VALUES (?, ?, ?) ON CONFLICT(wallet, token) DO NOTHING")
      .run(wallet.toLowerCase(), token.toLowerCase(), amount.toString());
  }

  insertQuote(row: QuoteRow): void {
    this.db
      .prepare(
        `INSERT INTO quotes (
          id, pair_id, side, amount_in, expected_out, min_out, fee, fee_asset, price_usd_micro, slippage_bps,
          price_impact_bps, route_json, expires_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        row.id,
        row.pairId,
        row.side,
        row.amountIn,
        row.expectedOut,
        row.minOut,
        row.fee,
        row.feeAsset,
        row.priceUsdMicro,
        row.slippageBps,
        row.priceImpactBps,
        row.routeJson,
        row.expiresAt,
        row.createdAt,
      );
  }

  expireQuote(id: string, expiresAt: string): void {
    this.db.prepare("UPDATE quotes SET expires_at = ? WHERE id = ?").run(expiresAt, id);
  }

  getQuote(id: string): QuoteRow | null {
    const row = this.db.prepare("SELECT * FROM quotes WHERE id = ?").get(id) as SqlRow | undefined;
    if (!row) return null;
    return {
      id: text(row, "id"),
      pairId: text(row, "pair_id"),
      side: text(row, "side") as "BUY" | "SELL",
      amountIn: text(row, "amount_in"),
      expectedOut: text(row, "expected_out"),
      minOut: text(row, "min_out"),
      fee: text(row, "fee"),
      feeAsset: text(row, "fee_asset"),
      priceUsdMicro: text(row, "price_usd_micro"),
      slippageBps: Number(row.slippage_bps),
      priceImpactBps: Number(row.price_impact_bps),
      routeJson: text(row, "route_json"),
      expiresAt: text(row, "expires_at"),
      createdAt: text(row, "created_at"),
    };
  }

  insertProposal(row: ProposalRow): void {
    this.db
      .prepare(
        `INSERT INTO proposals (
          id, pair_id, side, notional_usd_micro, slippage_bps, quote_id, evidence_json, status, order_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        row.id,
        row.pairId,
        row.side,
        row.notionalUsdMicro,
        row.slippageBps,
        row.quoteId,
        row.evidenceJson,
        row.status,
        row.orderId,
        row.createdAt,
        row.updatedAt,
      );
  }

  getProposal(id: string): ProposalRow | null {
    const row = this.db.prepare("SELECT * FROM proposals WHERE id = ?").get(id) as SqlRow | undefined;
    if (!row) return null;
    return {
      id: text(row, "id"),
      pairId: text(row, "pair_id"),
      side: text(row, "side") as "BUY" | "SELL",
      notionalUsdMicro: text(row, "notional_usd_micro"),
      slippageBps: Number(row.slippage_bps),
      quoteId: text(row, "quote_id"),
      evidenceJson: text(row, "evidence_json"),
      status: text(row, "status"),
      orderId: nullable(row, "order_id"),
      createdAt: text(row, "created_at"),
      updatedAt: text(row, "updated_at"),
    };
  }

  markProposal(id: string, status: string, orderId: string | null, updatedAt: string): void {
    this.db.prepare("UPDATE proposals SET status = ?, order_id = ?, updated_at = ? WHERE id = ?").run(status, orderId, updatedAt, id);
  }

  setProposalQuote(id: string, quoteId: string, updatedAt: string): void {
    this.db.prepare("UPDATE proposals SET quote_id = ?, updated_at = ? WHERE id = ?").run(quoteId, updatedAt, id);
  }

  insertAgent(row: AgentRow): void {
    this.db
      .prepare(
        `INSERT INTO agents (id, owner, name, strategy_json, status, cycle, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(row.id, row.owner, row.name, JSON.stringify(row.strategy), row.status, row.cycle, row.createdAt, row.updatedAt);
  }

  getAgent(id: string): AgentRow | null {
    const row = this.db.prepare("SELECT * FROM agents WHERE id = ?").get(id) as SqlRow | undefined;
    return row ? mapAgent(row) : null;
  }

  listActiveAgents(): AgentRow[] {
    return (this.db.prepare("SELECT * FROM agents WHERE status = 'active' ORDER BY created_at").all() as SqlRow[]).map(mapAgent);
  }

  listEvaluableAgents(): AgentRow[] {
    return (this.db.prepare("SELECT * FROM agents WHERE status IN ('active', 'paused') ORDER BY created_at").all() as SqlRow[]).map(mapAgent);
  }

  listAgents(owner?: string): AgentRow[] {
    if (!owner) return (this.db.prepare("SELECT * FROM agents ORDER BY created_at").all() as SqlRow[]).map(mapAgent);
    return (this.db.prepare("SELECT * FROM agents WHERE owner = ? ORDER BY created_at").all(owner.toLowerCase()) as SqlRow[]).map(mapAgent);
  }

  setAgentStatus(id: string, status: string, updatedAt: string): void {
    this.db.prepare("UPDATE agents SET status = ?, updated_at = ? WHERE id = ?").run(status, updatedAt, id);
  }

  bumpCycle(id: string, updatedAt: string): void {
    this.db.prepare("UPDATE agents SET cycle = cycle + 1, updated_at = ? WHERE id = ?").run(updatedAt, id);
  }

  insertPermission(row: PermissionRow): void {
    this.db
      .prepare(
        `INSERT INTO permissions (
          id, agent_id, owner, allowed_markets_json, allowed_sides_json, max_notional_usd_micro,
          total_spend_cap_usd_micro, daily_spend_cap_usd_micro, max_slippage_bps, expires_at, revoked_at,
          nonce, revision, delegation_signature, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        row.id,
        row.agentId,
        row.owner,
        JSON.stringify(row.allowedMarkets),
        JSON.stringify(row.allowedSides),
        row.maxNotionalUsdMicro,
        row.totalSpendCapUsdMicro,
        row.dailySpendCapUsdMicro,
        row.maxSlippageBps,
        row.expiresAt,
        row.revokedAt,
        row.nonce,
        row.revision,
        row.delegationSignature,
        row.createdAt,
        row.updatedAt,
      );
  }

  getPermission(agentId: string): PermissionRow | null {
    const row = this.db.prepare("SELECT * FROM permissions WHERE agent_id = ?").get(agentId) as SqlRow | undefined;
    if (!row) return null;
    return {
      id: text(row, "id"),
      agentId: text(row, "agent_id"),
      owner: text(row, "owner"),
      allowedMarkets: JSON.parse(text(row, "allowed_markets_json")) as string[],
      allowedSides: JSON.parse(text(row, "allowed_sides_json")) as string[],
      maxNotionalUsdMicro: text(row, "max_notional_usd_micro"),
      totalSpendCapUsdMicro: text(row, "total_spend_cap_usd_micro"),
      dailySpendCapUsdMicro: text(row, "daily_spend_cap_usd_micro"),
      maxSlippageBps: Number(row.max_slippage_bps),
      expiresAt: text(row, "expires_at"),
      revokedAt: nullable(row, "revoked_at"),
      nonce: text(row, "nonce"),
      revision: Number(row.revision),
      delegationSignature: text(row, "delegation_signature"),
      createdAt: text(row, "created_at"),
      updatedAt: text(row, "updated_at"),
    };
  }

  revokePermission(agentId: string, revokedAt: string): void {
    this.db
      .prepare("UPDATE permissions SET revoked_at = ?, revision = revision + 1, updated_at = ? WHERE agent_id = ?")
      .run(revokedAt, revokedAt, agentId);
  }

  insertOrder(row: OrderRow): void {
    this.db
      .prepare(
        `INSERT INTO orders (
          id, mode, pair_id, side, status, wallet, agent_id, quote_id, proposal_id, amount_in, amount_out, min_out,
          fee, slippage_bps, notional_usd_micro, idempotency_key, signature, evidence_json, skip_reason, tx_ref,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        row.id,
        row.mode,
        row.pairId,
        row.side,
        row.status,
        row.wallet,
        row.agentId,
        row.quoteId,
        row.proposalId,
        row.amountIn,
        row.amountOut,
        row.minOut,
        row.fee,
        row.slippageBps,
        row.notionalUsdMicro,
        row.idempotencyKey,
        row.signature,
        row.evidenceJson,
        row.skipReason,
        row.txRef,
        row.createdAt,
        row.updatedAt,
      );
  }

  updateOrder(id: string, patch: Partial<Pick<OrderRow, "status" | "amountOut" | "fee" | "skipReason" | "txRef" | "updatedAt">>): void {
    const current = this.getOrder(id);
    if (!current) throw new Error(`Order ${id} not found`);
    const next = { ...current, ...patch };
    this.db
      .prepare("UPDATE orders SET status = ?, amount_out = ?, fee = ?, skip_reason = ?, tx_ref = ?, updated_at = ? WHERE id = ?")
      .run(next.status, next.amountOut, next.fee, next.skipReason, next.txRef, next.updatedAt, id);
  }

  getOrder(id: string): OrderRow | null {
    const row = this.db.prepare("SELECT * FROM orders WHERE id = ?").get(id) as SqlRow | undefined;
    return row ? mapOrder(row) : null;
  }

  getOrderByIdempotency(key: string): OrderRow | null {
    const row = this.db.prepare("SELECT * FROM orders WHERE idempotency_key = ?").get(key) as SqlRow | undefined;
    return row ? mapOrder(row) : null;
  }

  listOrders(filter: { agentId?: string; mode?: string; wallet?: string } = {}): OrderRow[] {
    const clauses: string[] = [];
    const args: string[] = [];
    if (filter.agentId) {
      clauses.push("agent_id = ?");
      args.push(filter.agentId);
    }
    if (filter.mode) {
      clauses.push("mode = ?");
      args.push(filter.mode);
    }
    if (filter.wallet) {
      clauses.push("wallet = ?");
      args.push(filter.wallet.toLowerCase());
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    return (this.db.prepare(`SELECT * FROM orders ${where} ORDER BY created_at`).all(...args) as SqlRow[]).map(mapOrder);
  }

  rewriteIdempotencyKey(id: string, idempotencyKey: string): void {
    this.db.prepare("UPDATE orders SET idempotency_key = ? WHERE id = ?").run(idempotencyKey, id);
  }

  countOrders(): number {
    const row = this.db.prepare("SELECT COUNT(*) AS n FROM orders").get() as SqlRow;
    return Number(row.n);
  }

  appendOrderEvent(orderId: string, status: string, detail: unknown, createdAt: string): void {
    this.db
      .prepare("INSERT INTO order_events (order_id, status, detail_json, created_at) VALUES (?, ?, ?, ?)")
      .run(orderId, status, JSON.stringify(detail ?? {}), createdAt);
  }

  listOrderEvents(orderId: string): { status: string; detail: unknown; createdAt: string }[] {
    return (this.db.prepare("SELECT * FROM order_events WHERE order_id = ? ORDER BY id").all(orderId) as SqlRow[]).map((row) => ({
      status: text(row, "status"),
      detail: JSON.parse(text(row, "detail_json")),
      createdAt: text(row, "created_at"),
    }));
  }

  insertEvaluation(row: EvaluationRow): void {
    this.db
      .prepare(
        `INSERT INTO evaluations (id, agent_id, decision, reason, intent, fingerprint, inputs_json, order_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(row.id, row.agentId, row.decision, row.reason, row.intent, row.fingerprint, JSON.stringify(row.inputs ?? {}), row.orderId, row.createdAt);
  }

  latestEvaluation(agentId: string): EvaluationRow | null {
    const row = this.db.prepare("SELECT * FROM evaluations WHERE agent_id = ? ORDER BY created_at DESC, id DESC LIMIT 1").get(agentId) as
      | SqlRow
      | undefined;
    return row ? mapEvaluation(row) : null;
  }

  listEvaluations(agentId: string): EvaluationRow[] {
    return (this.db.prepare("SELECT * FROM evaluations WHERE agent_id = ? ORDER BY created_at, id").all(agentId) as SqlRow[]).map(mapEvaluation);
  }

  appendAudit(entry: { actor: string; action: string; entityType: string; entityId: string; detail: unknown; createdAt: string }): void {
    this.db
      .prepare("INSERT INTO audit_log (actor, action, entity_type, entity_id, detail_json, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(entry.actor, entry.action, entry.entityType, entry.entityId, JSON.stringify(entry.detail ?? {}), entry.createdAt);
  }

  listAudit(filter: { entityId?: string; action?: string } = {}): AuditRow[] {
    const clauses: string[] = [];
    const args: string[] = [];
    if (filter.entityId) {
      clauses.push("entity_id = ?");
      args.push(filter.entityId);
    }
    if (filter.action) {
      clauses.push("action = ?");
      args.push(filter.action);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    return (this.db.prepare(`SELECT * FROM audit_log ${where} ORDER BY id`).all(...args) as SqlRow[]).map((row) => ({
      id: Number(row.id),
      actor: text(row, "actor"),
      action: text(row, "action"),
      entityType: text(row, "entity_type"),
      entityId: text(row, "entity_id"),
      detail: JSON.parse(text(row, "detail_json")),
      createdAt: text(row, "created_at"),
    }));
  }

  insertFill(row: FillRow): boolean {
    const result = this.db
      .prepare(
        `INSERT INTO fills (
          idempotency_key, order_id, pair_id, side, wallet, amount_in, amount_out, fee, price_usd_micro, tx_ref, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(idempotency_key) DO NOTHING`,
      )
      .run(
        row.idempotencyKey,
        row.orderId,
        row.pairId,
        row.side,
        row.wallet,
        row.amountIn,
        row.amountOut,
        row.fee,
        row.priceUsdMicro,
        row.txRef,
        row.createdAt,
      );
    return Number(result.changes) === 1;
  }

  getFill(idempotencyKey: string): FillRow | null {
    const row = this.db.prepare("SELECT * FROM fills WHERE idempotency_key = ?").get(idempotencyKey) as SqlRow | undefined;
    if (!row) return null;
    return {
      idempotencyKey: text(row, "idempotency_key"),
      orderId: text(row, "order_id"),
      pairId: text(row, "pair_id"),
      side: text(row, "side") as "BUY" | "SELL",
      wallet: text(row, "wallet"),
      amountIn: text(row, "amount_in"),
      amountOut: text(row, "amount_out"),
      fee: text(row, "fee"),
      priceUsdMicro: text(row, "price_usd_micro"),
      txRef: text(row, "tx_ref"),
      createdAt: text(row, "created_at"),
    };
  }

  countFills(): number {
    const row = this.db.prepare("SELECT COUNT(*) AS n FROM fills").get() as SqlRow;
    return Number(row.n);
  }

  insertPosition(row: PositionRow): void {
    this.db
      .prepare(
        `INSERT INTO positions (id, agent_id, wallet, pair_id, quantity, avg_entry_usd_micro, status, opened_at, closed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(row.id, row.agentId, row.wallet, row.pairId, row.quantity, row.avgEntryUsdMicro, row.status, row.openedAt, row.closedAt);
  }

  getOpenPosition(agentId: string, pairId: string): PositionRow | null {
    const row = this.db
      .prepare("SELECT * FROM positions WHERE agent_id = ? AND pair_id = ? AND status = 'open'")
      .get(agentId, pairId) as SqlRow | undefined;
    return row ? mapPosition(row) : null;
  }

  closePosition(id: string, closedAt: string): void {
    this.db.prepare("UPDATE positions SET status = 'closed', quantity = '0', closed_at = ? WHERE id = ?").run(closedAt, id);
  }

  recordSpend(agentId: string, orderId: string, notionalUsdMicro: string, createdAt: string): void {
    this.db
      .prepare("INSERT INTO spends (agent_id, order_id, notional_usd_micro, created_at) VALUES (?, ?, ?, ?)")
      .run(agentId, orderId, notionalUsdMicro, createdAt);
  }

  spendSince(agentId: string, sinceIso: string): bigint {
    const row = this.db
      .prepare("SELECT COALESCE(SUM(CAST(notional_usd_micro AS INTEGER)), 0) AS n FROM spends WHERE agent_id = ? AND created_at >= ?")
      .get(agentId, sinceIso) as SqlRow;
    return BigInt(text(row, "n"));
  }

  totalSpend(agentId: string): bigint {
    const row = this.db
      .prepare("SELECT COALESCE(SUM(CAST(notional_usd_micro AS INTEGER)), 0) AS n FROM spends WHERE agent_id = ?")
      .get(agentId) as SqlRow;
    return BigInt(text(row, "n"));
  }

  reducePosition(id: string, quantity: string): void {
    this.db.prepare("UPDATE positions SET quantity = ? WHERE id = ? AND status = 'open'").run(quantity, id);
  }

  createChatSession(row: ChatSessionRow): void {
    this.db
      .prepare(
        `INSERT INTO chat_sessions (id, mode, pair_id, draft_json, draft_hash, pending_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(row.id, row.mode, row.pairId, row.draftJson, row.draftHash, row.pendingJson, row.createdAt, row.updatedAt);
  }

  getChatSession(id: string): ChatSessionRow | null {
    const row = this.db.prepare("SELECT * FROM chat_sessions WHERE id = ?").get(id) as SqlRow | undefined;
    return row ? mapChatSession(row) : null;
  }

  updateChatSession(id: string, patch: { mode?: string; pairId?: string | null; draftJson?: string | null; draftHash?: string | null; pendingJson?: string | null; updatedAt: string }): void {
    const current = this.getChatSession(id);
    if (!current) return;
    this.db
      .prepare(
        `UPDATE chat_sessions
         SET mode = ?, pair_id = ?, draft_json = ?, draft_hash = ?, pending_json = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.mode ?? current.mode,
        patch.pairId === undefined ? current.pairId : patch.pairId,
        patch.draftJson === undefined ? current.draftJson : patch.draftJson,
        patch.draftHash === undefined ? current.draftHash : patch.draftHash,
        patch.pendingJson === undefined ? current.pendingJson : patch.pendingJson,
        patch.updatedAt,
        id,
      );
  }

  insertChatMessage(row: ChatMessageRow): void {
    this.db
      .prepare("INSERT INTO chat_messages (id, session_id, role, body, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(row.id, row.sessionId, row.role, row.body, row.payloadJson, row.createdAt);
  }

  listChatMessages(sessionId: string): ChatMessageRow[] {
    return (this.db.prepare("SELECT * FROM chat_messages WHERE session_id = ? ORDER BY created_at").all(sessionId) as SqlRow[]).map(mapChatMessage);
  }
}

function mapMarket(row: SqlRow): MarketRow {
  return {
    pairId: text(row, "pair_id"),
    chainId: Number(row.chain_id),
    symbol: text(row, "symbol"),
    baseAddress: text(row, "base_address"),
    baseSymbol: text(row, "base_symbol"),
    baseDecimals: Number(row.base_decimals),
    quoteAddress: text(row, "quote_address"),
    quoteSymbol: text(row, "quote_symbol"),
    quoteDecimals: Number(row.quote_decimals),
    quotePriceUsdMicro: text(row, "quote_price_usd_micro"),
    venue: text(row, "venue"),
    router: text(row, "router"),
    factory: text(row, "factory"),
    dex: text(row, "dex"),
    reserveBase: text(row, "reserve_base"),
    reserveQuote: text(row, "reserve_quote"),
    feeBps: Number(row.fee_bps),
    priceUsdMicro: text(row, "price_usd_micro"),
    volume24hUsdMicro: text(row, "volume_24h_usd_micro"),
    liquidityUsdMicro: text(row, "liquidity_usd_micro"),
    change24hBps: Number(row.change_24h_bps),
    volume15mUsdMicro: row.volume_15m_usd_micro == null ? "0" : String(row.volume_15m_usd_micro),
    volumePrev15mUsdMicro: row.volume_prev_15m_usd_micro == null ? "0" : String(row.volume_prev_15m_usd_micro),
    status: text(row, "status"),
    sourceLabel: text(row, "source_label"),
    fixtureLabel: nullable(row, "fixture_label"),
    updatedAt: text(row, "updated_at"),
  };
}

function mapAgent(row: SqlRow): AgentRow {
  return {
    id: text(row, "id"),
    owner: text(row, "owner"),
    name: text(row, "name"),
    strategy: JSON.parse(text(row, "strategy_json")) as Strategy,
    status: text(row, "status"),
    cycle: Number(row.cycle),
    createdAt: text(row, "created_at"),
    updatedAt: text(row, "updated_at"),
  };
}

function mapOrder(row: SqlRow): OrderRow {
  return {
    id: text(row, "id"),
    mode: text(row, "mode"),
    pairId: text(row, "pair_id"),
    side: text(row, "side") as "BUY" | "SELL",
    status: text(row, "status"),
    wallet: text(row, "wallet"),
    agentId: nullable(row, "agent_id"),
    quoteId: nullable(row, "quote_id"),
    proposalId: nullable(row, "proposal_id"),
    amountIn: text(row, "amount_in"),
    amountOut: nullable(row, "amount_out"),
    minOut: text(row, "min_out"),
    fee: nullable(row, "fee"),
    slippageBps: Number(row.slippage_bps),
    notionalUsdMicro: text(row, "notional_usd_micro"),
    idempotencyKey: text(row, "idempotency_key"),
    signature: nullable(row, "signature"),
    evidenceJson: nullable(row, "evidence_json"),
    skipReason: nullable(row, "skip_reason"),
    txRef: nullable(row, "tx_ref"),
    createdAt: text(row, "created_at"),
    updatedAt: text(row, "updated_at"),
  };
}

function mapEvaluation(row: SqlRow): EvaluationRow {
  return {
    id: text(row, "id"),
    agentId: text(row, "agent_id"),
    decision: text(row, "decision"),
    reason: nullable(row, "reason"),
    intent: nullable(row, "intent"),
    fingerprint: text(row, "fingerprint"),
    inputs: JSON.parse(text(row, "inputs_json")),
    orderId: nullable(row, "order_id"),
    createdAt: text(row, "created_at"),
  };
}

function mapChatSession(row: SqlRow): ChatSessionRow {
  return {
    id: text(row, "id"),
    mode: text(row, "mode"),
    pairId: nullable(row, "pair_id"),
    draftJson: nullable(row, "draft_json"),
    draftHash: nullable(row, "draft_hash"),
    pendingJson: nullable(row, "pending_json"),
    createdAt: text(row, "created_at"),
    updatedAt: text(row, "updated_at"),
  };
}

function mapChatMessage(row: SqlRow): ChatMessageRow {
  return {
    id: text(row, "id"),
    sessionId: text(row, "session_id"),
    role: text(row, "role"),
    body: text(row, "body"),
    payloadJson: text(row, "payload_json"),
    createdAt: text(row, "created_at"),
  };
}

function mapPosition(row: SqlRow): PositionRow {
  return {
    id: text(row, "id"),
    agentId: text(row, "agent_id"),
    wallet: text(row, "wallet"),
    pairId: text(row, "pair_id"),
    quantity: text(row, "quantity"),
    avgEntryUsdMicro: text(row, "avg_entry_usd_micro"),
    status: text(row, "status"),
    openedAt: text(row, "opened_at"),
    closedAt: nullable(row, "closed_at"),
  };
}
