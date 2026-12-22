-- SApay demo schema. PostgreSQL 16+.
-- This creates database structures only; it does not connect to banks or move real money.
BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS app_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  external_ref VARCHAR(128) NOT NULL UNIQUE,
  email VARCHAR(254),
  password_hash TEXT,
  status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'SUSPENDED', 'CLOSED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_app_users_email ON app_users(email) WHERE email IS NOT NULL;

CREATE TABLE IF NOT EXISTS wallets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES app_users(id),
  currency CHAR(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'FROZEN', 'CLOSED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, currency, id)
);

-- Balances are derived from ledger_postings; do not store a mutable balance here.
CREATE TABLE IF NOT EXISTS ledger_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_id UUID REFERENCES wallets(id),
  account_code VARCHAR(96) NOT NULL UNIQUE,
  account_type VARCHAR(24) NOT NULL
    CHECK (account_type IN ('WALLET', 'CLEARING', 'DEMO_ISSUANCE', 'FEE', 'SUSPENSE')),
  currency CHAR(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (account_type = 'WALLET' AND wallet_id IS NOT NULL) OR
    (account_type <> 'WALLET' AND wallet_id IS NULL)
  )
);

CREATE TABLE IF NOT EXISTS journal_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id UUID REFERENCES app_users(id),
  entry_type VARCHAR(24) NOT NULL,
  CONSTRAINT journal_demo_types_v2
    CHECK (entry_type IN ('DEMO_CREDIT', 'TRANSFER', 'REVERSAL', 'FEE', 'DEMO_BILL', 'DEMO_POS')),
  reference VARCHAR(160) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'POSTED'
    CHECK (status IN ('POSTED', 'REVERSED')),
  description TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Extend existing demo databases without rewriting journals.
DO $sapay$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'journal_entries'::regclass AND conname = 'journal_demo_types_v2'
  ) THEN
    ALTER TABLE journal_entries DROP CONSTRAINT IF EXISTS journal_entries_entry_type_check;
    ALTER TABLE journal_entries ADD CONSTRAINT journal_demo_types_v2
      CHECK (entry_type IN ('DEMO_CREDIT', 'TRANSFER', 'REVERSAL', 'FEE', 'DEMO_BILL', 'DEMO_POS'));
  END IF;
END
$sapay$;

-- Keep additive safety for existing databases if DB_AUTO_MIGRATE re-runs 001_schema.sql.
ALTER TABLE journal_entries ADD COLUMN IF NOT EXISTS owner_user_id UUID REFERENCES app_users(id);
ALTER TABLE journal_entries DROP CONSTRAINT IF EXISTS journal_entries_entry_type_reference_key;
CREATE UNIQUE INDEX IF NOT EXISTS idx_journal_entries_user_type_ref
  ON journal_entries (owner_user_id, entry_type, reference)
  WHERE owner_user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_journal_entries_legacy_type_ref
  ON journal_entries (entry_type, reference)
  WHERE owner_user_id IS NULL;

CREATE TABLE IF NOT EXISTS ledger_postings (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  journal_entry_id UUID NOT NULL REFERENCES journal_entries(id),
  account_id UUID NOT NULL REFERENCES ledger_accounts(id),
  side VARCHAR(6) NOT NULL CHECK (side IN ('DEBIT', 'CREDIT')),
  amount_minor NUMERIC(38, 0) NOT NULL CHECK (amount_minor > 0),
  currency CHAR(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wallets_user ON wallets(user_id);
CREATE INDEX IF NOT EXISTS idx_postings_account_created ON ledger_postings(account_id, created_at);
CREATE INDEX IF NOT EXISTS idx_postings_journal ON ledger_postings(journal_entry_id);
CREATE INDEX IF NOT EXISTS idx_journals_created ON journal_entries(created_at DESC);

CREATE TABLE IF NOT EXISTS transfers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  from_wallet_id UUID NOT NULL REFERENCES wallets(id),
  to_wallet_id UUID NOT NULL REFERENCES wallets(id),
  amount_minor NUMERIC(38, 0) NOT NULL CHECK (amount_minor > 0),
  currency CHAR(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  status VARCHAR(16) NOT NULL DEFAULT 'COMPLETED'
    CHECK (status IN ('PENDING', 'COMPLETED', 'FAILED', 'REVERSED')),
  journal_entry_id UUID REFERENCES journal_entries(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (from_wallet_id <> to_wallet_id)
);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id UUID REFERENCES app_users(id),
  idempotency_key VARCHAR(128) NOT NULL,
  request_hash CHAR(64) NOT NULL,
  response_status INTEGER,
  response_body JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ
);

ALTER TABLE idempotency_keys ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES app_users(id);
ALTER TABLE idempotency_keys DROP CONSTRAINT IF EXISTS idempotency_keys_idempotency_key_key;
CREATE UNIQUE INDEX IF NOT EXISTS idx_idempotency_keys_user_key
  ON idempotency_keys (user_id, idempotency_key)
  WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_idempotency_keys_legacy_key
  ON idempotency_keys (idempotency_key)
  WHERE user_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_idempotency_keys_expires
  ON idempotency_keys (expires_at)
  WHERE expires_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_ref VARCHAR(128),
  action VARCHAR(96) NOT NULL,
  entity_type VARCHAR(64) NOT NULL,
  entity_id VARCHAR(128),
  correlation_id VARCHAR(128),
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON audit_logs (entity_type, entity_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON audit_logs (actor_ref, created_at DESC);

-- Password reset: only a SHA-256 hash of each single-use token is stored.
CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES app_users(id),
  token_hash CHAR(64) NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user ON password_reset_tokens(user_id, created_at DESC);

-- Server-side sessions: stores only SHA-256 hashes of opaque refresh tokens.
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

-- Prevent ordinary application roles from updating/deleting posted ledger records.
-- A production deployment should use a separate migration owner and least-privilege app role.
CREATE OR REPLACE FUNCTION prevent_posting_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'ledger postings are append-only';
END;
$$;

DROP TRIGGER IF EXISTS ledger_postings_no_update ON ledger_postings;
CREATE TRIGGER ledger_postings_no_update
BEFORE UPDATE OR DELETE ON ledger_postings
FOR EACH ROW EXECUTE FUNCTION prevent_posting_mutation();

-- Ensure every posting currency matches its ledger account currency.
CREATE OR REPLACE FUNCTION assert_posting_currency_matches_account()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  acct_currency CHAR(3);
BEGIN
  SELECT currency INTO acct_currency FROM ledger_accounts WHERE id = NEW.account_id;
  IF acct_currency IS NULL THEN
    RAISE EXCEPTION 'ledger account % not found', NEW.account_id;
  END IF;
  IF NEW.currency <> acct_currency THEN
    RAISE EXCEPTION 'posting currency % does not match account currency %', NEW.currency, acct_currency;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS ledger_postings_currency_match ON ledger_postings;
CREATE TRIGGER ledger_postings_currency_match
BEFORE INSERT ON ledger_postings
FOR EACH ROW EXECUTE FUNCTION assert_posting_currency_matches_account();

-- Enforce double-entry balance per currency at transaction COMMIT.
CREATE OR REPLACE FUNCTION assert_journal_balanced()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM ledger_postings
    WHERE journal_entry_id = NEW.journal_entry_id
    GROUP BY currency
    HAVING SUM(CASE WHEN side = 'DEBIT' THEN amount_minor ELSE -amount_minor END) <> 0
  ) THEN
    RAISE EXCEPTION 'journal entry % is unbalanced', NEW.journal_entry_id;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS ledger_journal_balanced_check ON ledger_postings;
CREATE CONSTRAINT TRIGGER ledger_journal_balanced_check
AFTER INSERT ON ledger_postings
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION assert_journal_balanced();

-- Ensure idempotent legacy ownership backfill on existing databases before recreating immutability triggers.
DROP TRIGGER IF EXISTS journal_entries_immutable ON journal_entries;

UPDATE journal_entries j
SET owner_user_id = src.user_id
FROM (
  SELECT t.journal_entry_id, w.user_id
  FROM transfers t
  JOIN wallets w ON w.id = t.from_wallet_id
) src
WHERE j.id = src.journal_entry_id
  AND j.entry_type = 'TRANSFER'
  AND j.owner_user_id IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM journal_entries j2
    WHERE j2.owner_user_id = src.user_id
      AND j2.entry_type = j.entry_type
      AND j2.reference = j.reference
  );

UPDATE journal_entries j
SET owner_user_id = src.user_id
FROM (
  SELECT DISTINCT ON (p.journal_entry_id) p.journal_entry_id, w.user_id
  FROM ledger_postings p
  JOIN ledger_accounts a ON a.id = p.account_id AND a.account_type = 'WALLET'
  JOIN wallets w ON w.id = a.wallet_id
  ORDER BY p.journal_entry_id, p.id
) src
WHERE j.id = src.journal_entry_id
  AND j.entry_type = 'DEMO_CREDIT'
  AND j.owner_user_id IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM journal_entries j2
    WHERE j2.owner_user_id = src.user_id
      AND j2.entry_type = j.entry_type
      AND j2.reference = j.reference
  );

UPDATE idempotency_keys ik
SET user_id = j.owner_user_id
FROM journal_entries j
WHERE ik.user_id IS NULL
  AND j.owner_user_id IS NOT NULL
  AND j.entry_type = 'TRANSFER'
  AND j.id::text = ik.response_body->>'journalEntryId'
  AND NOT EXISTS (
    SELECT 1 FROM idempotency_keys ik2
    WHERE ik2.user_id = j.owner_user_id
      AND ik2.idempotency_key = ik.idempotency_key
  );

-- Protect journal_entries and transfers from deletion and mutation of immutable fields.
CREATE OR REPLACE FUNCTION prevent_journal_entry_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'journal entries are immutable';
  END IF;
  IF NEW.id <> OLD.id
     OR NEW.entry_type <> OLD.entry_type
     OR NEW.reference <> OLD.reference
     OR NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id
     OR NEW.metadata IS DISTINCT FROM OLD.metadata
     OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'journal entry financial fields are immutable';
  END IF;
  IF OLD.status = 'REVERSED' AND NEW.status <> 'REVERSED' THEN
    RAISE EXCEPTION 'reversed journal entry cannot change status';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER journal_entries_immutable
BEFORE UPDATE OR DELETE ON journal_entries
FOR EACH ROW EXECUTE FUNCTION prevent_journal_entry_mutation();

CREATE OR REPLACE FUNCTION prevent_transfer_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'transfers are immutable';
  END IF;
  IF NEW.id <> OLD.id
     OR NEW.from_wallet_id <> OLD.from_wallet_id
     OR NEW.to_wallet_id <> OLD.to_wallet_id
     OR NEW.amount_minor <> OLD.amount_minor
     OR NEW.currency <> OLD.currency
     OR NEW.journal_entry_id IS DISTINCT FROM OLD.journal_entry_id
     OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'transfer financial fields are immutable';
  END IF;
  IF OLD.status = 'REVERSED' AND NEW.status <> 'REVERSED' THEN
    RAISE EXCEPTION 'reversed transfer cannot change status';
  END IF;
  IF OLD.status = 'COMPLETED' AND NEW.status NOT IN ('COMPLETED', 'REVERSED') THEN
    RAISE EXCEPTION 'completed transfer can only transition to REVERSED';
  END IF;
  IF OLD.status = 'FAILED' AND NEW.status <> 'FAILED' THEN
    RAISE EXCEPTION 'failed transfer cannot change status';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS transfers_immutable ON transfers;
CREATE TRIGGER transfers_immutable
BEFORE UPDATE OR DELETE ON transfers
FOR EACH ROW EXECUTE FUNCTION prevent_transfer_mutation();

COMMIT;
