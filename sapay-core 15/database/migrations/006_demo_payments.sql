-- Additive migration: enable simulated POS (DEMO_POS) and bill (DEMO_BILL) payment journal types.
-- Safe to run multiple times on PostgreSQL 16+.
BEGIN;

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

COMMIT;
