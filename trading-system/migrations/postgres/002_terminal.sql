-- Postgres twin of migrations/002_terminal.sql. The runtime does not apply this file.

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
