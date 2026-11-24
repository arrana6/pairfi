-- PairFi trading system schema (SQLite).
-- Isolated from the main DApp Prisma schema. Applied in filename order.

CREATE TABLE schema_migrations (
  id TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE markets (
  pair_id TEXT PRIMARY KEY,
  chain_id INTEGER NOT NULL,
  symbol TEXT NOT NULL,
  base_address TEXT NOT NULL,
  base_symbol TEXT NOT NULL,
  base_decimals INTEGER NOT NULL,
  quote_address TEXT NOT NULL,
  quote_symbol TEXT NOT NULL,
  quote_decimals INTEGER NOT NULL,
  quote_price_usd_micro TEXT NOT NULL,
  venue TEXT NOT NULL,
  router TEXT NOT NULL,
  factory TEXT NOT NULL,
  dex TEXT NOT NULL,
  reserve_base TEXT NOT NULL,
  reserve_quote TEXT NOT NULL,
  fee_bps INTEGER NOT NULL,
  price_usd_micro TEXT NOT NULL,
  volume_24h_usd_micro TEXT NOT NULL,
  liquidity_usd_micro TEXT NOT NULL,
  change_24h_bps INTEGER NOT NULL,
  status TEXT NOT NULL,
  source_label TEXT NOT NULL,
  fixture_label TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE candles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pair_id TEXT NOT NULL,
  t TEXT NOT NULL,
  close_usd_micro TEXT NOT NULL,
  volume_usd_micro TEXT NOT NULL,
  liquidity_usd_micro TEXT NOT NULL
);

CREATE INDEX candles_pair_t ON candles(pair_id, t);

CREATE TABLE events (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  pair_id TEXT NOT NULL,
  verified INTEGER NOT NULL,
  payload_json TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  source_label TEXT NOT NULL
);

CREATE INDEX events_pair ON events(pair_id, observed_at);

CREATE TABLE balances (
  wallet TEXT NOT NULL,
  token TEXT NOT NULL,
  amount TEXT NOT NULL,
  PRIMARY KEY (wallet, token)
);

CREATE TABLE quotes (
  id TEXT PRIMARY KEY,
  pair_id TEXT NOT NULL,
  side TEXT NOT NULL,
  amount_in TEXT NOT NULL,
  expected_out TEXT NOT NULL,
  min_out TEXT NOT NULL,
  fee TEXT NOT NULL,
  fee_asset TEXT NOT NULL,
  price_usd_micro TEXT NOT NULL,
  slippage_bps INTEGER NOT NULL,
  price_impact_bps INTEGER NOT NULL,
  route_json TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE proposals (
  id TEXT PRIMARY KEY,
  pair_id TEXT NOT NULL,
  side TEXT NOT NULL,
  notional_usd_micro TEXT NOT NULL,
  slippage_bps INTEGER NOT NULL,
  quote_id TEXT NOT NULL,
  evidence_json TEXT NOT NULL,
  status TEXT NOT NULL,
  order_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE agents (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  name TEXT NOT NULL,
  strategy_json TEXT NOT NULL,
  status TEXT NOT NULL,
  cycle INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE permissions (
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL UNIQUE,
  owner TEXT NOT NULL,
  allowed_markets_json TEXT NOT NULL,
  allowed_sides_json TEXT NOT NULL,
  max_notional_usd_micro TEXT NOT NULL,
  total_spend_cap_usd_micro TEXT NOT NULL,
  daily_spend_cap_usd_micro TEXT NOT NULL,
  max_slippage_bps INTEGER NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  nonce TEXT NOT NULL,
  revision INTEGER NOT NULL,
  delegation_signature TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  mode TEXT NOT NULL,
  pair_id TEXT NOT NULL,
  side TEXT NOT NULL,
  status TEXT NOT NULL,
  wallet TEXT NOT NULL,
  agent_id TEXT,
  quote_id TEXT,
  proposal_id TEXT,
  amount_in TEXT NOT NULL,
  amount_out TEXT,
  min_out TEXT NOT NULL,
  fee TEXT,
  slippage_bps INTEGER NOT NULL,
  notional_usd_micro TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  signature TEXT,
  evidence_json TEXT,
  skip_reason TEXT,
  tx_ref TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX orders_agent ON orders(agent_id, created_at);
CREATE INDEX orders_wallet ON orders(wallet, created_at);

CREATE TABLE order_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id TEXT NOT NULL,
  status TEXT NOT NULL,
  detail_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX order_events_order ON order_events(order_id, id);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  detail_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX audit_entity ON audit_log(entity_id, id);
CREATE INDEX audit_action ON audit_log(action, id);

CREATE TABLE fills (
  idempotency_key TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  pair_id TEXT NOT NULL,
  side TEXT NOT NULL,
  wallet TEXT NOT NULL,
  amount_in TEXT NOT NULL,
  amount_out TEXT NOT NULL,
  fee TEXT NOT NULL,
  price_usd_micro TEXT NOT NULL,
  tx_ref TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE positions (
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL,
  wallet TEXT NOT NULL,
  pair_id TEXT NOT NULL,
  quantity TEXT NOT NULL,
  avg_entry_usd_micro TEXT NOT NULL,
  status TEXT NOT NULL,
  opened_at TEXT NOT NULL,
  closed_at TEXT
);

CREATE INDEX positions_agent ON positions(agent_id, pair_id, status);

CREATE TABLE spends (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  notional_usd_micro TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX spends_agent ON spends(agent_id, created_at);
