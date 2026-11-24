-- Milestone 2: per-evaluation decision history for the paper terminal.
-- Applied only to the trading-system SQLite database.

CREATE TABLE evaluations (
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL,
  decision TEXT NOT NULL,
  reason TEXT,
  intent TEXT,
  fingerprint TEXT NOT NULL,
  inputs_json TEXT NOT NULL,
  order_id TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX evaluations_agent ON evaluations(agent_id, created_at);
