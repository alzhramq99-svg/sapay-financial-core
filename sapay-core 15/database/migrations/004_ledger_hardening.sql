-- Additive ledger hardening migration for existing SApay demo databases (PostgreSQL 16+).
-- Safe to run multiple times: preserves all existing wallets, journals, postings, and idempotency rows.
BEGIN;

-- 1. Scope idempotency keys per user (legacy NULL user_id rows keep global uniqueness).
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

-- 2. Scope journal references per owner user (legacy NULL owner_user_id rows keep global uniqueness).
ALTER TABLE journal_entries ADD COLUMN IF NOT EXISTS owner_user_id UUID REFERENCES app_users(id);
ALTER TABLE journal_entries DROP CONSTRAINT IF EXISTS journal_entries_entry_type_reference_key;
CREATE UNIQUE INDEX IF NOT EXISTS idx_journal_entries_user_type_ref
  ON journal_entries (owner_user_id, entry_type, reference)
  WHERE owner_user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_journal_entries_legacy_type_ref
  ON journal_entries (entry_type, reference)
  WHERE owner_user_id IS NULL;

-- 3. Audit log lookup indexes.
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON audit_logs (entity_type, entity_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON audit_logs (actor_ref, created_at DESC);

-- 4. Enforce currency consistency between ledger_postings and ledger_accounts.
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

-- 5. Deferred constraint trigger guaranteeing every journal entry balances per currency at COMMIT.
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

-- 6. Protect journal_entries and transfers from deletion and mutation of immutable fields.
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

DROP TRIGGER IF EXISTS journal_entries_immutable ON journal_entries;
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
  IF OLD.status IN ('COMPLETED', 'REVERSED') AND NEW.status = 'PENDING' THEN
    RAISE EXCEPTION 'completed or reversed transfer cannot revert to PENDING';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS transfers_immutable ON transfers;
CREATE TRIGGER transfers_immutable
BEFORE UPDATE OR DELETE ON transfers
FOR EACH ROW EXECUTE FUNCTION prevent_transfer_mutation();

COMMIT;
