-- Access tokens stay short. Refresh tokens keep a phone logged in.
-- family ties an access token to the refresh token that minted it.
ALTER TABLE sessions ADD COLUMN kind TEXT NOT NULL DEFAULT 'access';
ALTER TABLE sessions ADD COLUMN family TEXT;
CREATE INDEX IF NOT EXISTS idx_sessions_family ON sessions(family);
