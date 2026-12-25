-- Unified visitor session store written by lib/shipsite-auth.mjs (the platform
-- auth module). The site's own /api/auth/me and /api/auth/logout read this table
-- so sessions created by the auth module remain valid.
CREATE TABLE IF NOT EXISTS shipsite_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_sub TEXT NOT NULL DEFAULT '',
  user_email TEXT NOT NULL DEFAULT '',
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shipsite_sessions_token_hash ON shipsite_sessions (token_hash);
CREATE INDEX IF NOT EXISTS idx_shipsite_sessions_user_sub ON shipsite_sessions (user_sub);
