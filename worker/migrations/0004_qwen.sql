-- Qwen OAuth tokens stay on the server. token_enc / device_enc are AES-GCM blobs.
CREATE TABLE IF NOT EXISTS qwen_links (
  user_id TEXT PRIMARY KEY,
  token_enc TEXT NOT NULL,
  member_type TEXT,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS qwen_pending (
  user_id TEXT PRIMARY KEY,
  device_enc TEXT NOT NULL,
  user_code TEXT NOT NULL,
  interval_ms INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_poll_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS qwen_hits (
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_qwen_hits ON qwen_hits(user_id, kind, at);
