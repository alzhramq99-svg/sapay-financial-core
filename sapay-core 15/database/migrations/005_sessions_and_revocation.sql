-- Additive migration: server-side sessions with refresh-token rotation and instant revocation.
-- Safe to run multiple times on PostgreSQL 16+.
BEGIN;

CREATE TABLE IF NOT EXISTS user_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL DEFAULT gen_random_uuid(),
  family_created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_id UUID NOT NULL REFERENCES app_users(id),
  refresh_token_hash CHAR(64) NOT NULL UNIQUE,
  replaced_by_id UUID REFERENCES user_sessions(id),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  revoked_reason VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS family_created_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_user_sessions_user_active
  ON user_sessions (user_id)
  WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_user_sessions_family
  ON user_sessions (family_id);
CREATE INDEX IF NOT EXISTS idx_user_sessions_expires
  ON user_sessions (expires_at);

COMMIT;
