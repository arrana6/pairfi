-- Volume windows and chat transcripts for the trading beta.
-- Applied only to the trading-system SQLite database.

ALTER TABLE markets ADD COLUMN volume_15m_usd_micro TEXT NOT NULL DEFAULT '0';
ALTER TABLE markets ADD COLUMN volume_prev_15m_usd_micro TEXT NOT NULL DEFAULT '0';

CREATE TABLE chat_sessions (
  id TEXT PRIMARY KEY,
  mode TEXT NOT NULL,
  pair_id TEXT,
  draft_json TEXT,
  draft_hash TEXT,
  pending_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE chat_messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  role TEXT NOT NULL,
  body TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX chat_messages_session ON chat_messages(session_id, created_at);
