-- Postgres-ready equivalent of migrations/001_init.sql.
-- Milestone 1 runtime uses SQLite (node:sqlite) so setup needs no database daemon.
-- This file is the schema a future Postgres driver should apply. It is not executed
-- by the default setup command.

CREATE TABLE schema_migrations (
  id TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL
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
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE candles (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pair_id TEXT NOT NULL,
  t TIMESTAMPTZ NOT NULL,
  close_usd_micro TEXT NOT NULL,
  volume_usd_micro TEXT NOT NULL,
  liquidity_usd_micro TEXT NOT NULL
);

CREATE INDEX candles_pair_t ON candles(pair_id, t);

CREATE TABLE events (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  pair_id TEXT NOT NULL,
  verified BOOLEAN NOT NULL,
  payload_json TEXT NOT NULL,
  observed_at TIMESTAMPTZ NOT NULL,
  source_label TEXT NOT NULL
);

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
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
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
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE agents (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  name TEXT NOT NULL,
  strategy_json TEXT NOT NULL,
  status TEXT NOT NULL,
  cycle INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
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
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  nonce TEXT NOT NULL,
  revision INTEGER NOT NULL,
  delegation_signature TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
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
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE order_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id TEXT NOT NULL,
  status TEXT NOT NULL,
  detail_json TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE audit_log (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  detail_json TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);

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
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE positions (
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL,
  wallet TEXT NOT NULL,
  pair_id TEXT NOT NULL,
  quantity TEXT NOT NULL,
  avg_entry_usd_micro TEXT NOT NULL,
  status TEXT NOT NULL,
  opened_at TIMESTAMPTZ NOT NULL,
  closed_at TIMESTAMPTZ
);

CREATE TABLE spends (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  agent_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  notional_usd_micro TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);
