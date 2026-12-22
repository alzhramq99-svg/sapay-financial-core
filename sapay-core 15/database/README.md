# PostgreSQL schema (demo)

## Start PostgreSQL
From the project root:
```bash
cp .env.example .env
docker compose up -d postgres
docker compose ps
```
PostgreSQL is bound to `127.0.0.1` only, not exposed to the local network.

## Check tables
```bash
docker exec -it sapay-postgres psql -U sapay_app -d sapay_demo
```
Inside `psql`:
```sql
\\dt
SELECT table_name FROM information_schema.tables
WHERE table_schema = 'public' ORDER BY table_name;
\\q
```

## Reset demo data (DESTRUCTIVE)
This removes the local database volume and all data:
```bash
docker compose down -v
docker compose up -d postgres
```

## Design notes
- Monetary values use `NUMERIC(38,0)` integer minor units; avoid floating point.
- Wallet balances are intended to be derived from posted ledger entries, not directly edited.
- Transfer writes must insert transfer, journal entry, postings, and idempotency response in **one database transaction**.
- Lock affected wallet/account rows in a stable order (`SELECT ... FOR UPDATE`) before checking funds and posting.
- PostgreSQL enforces balanced double-entry journals per currency at `COMMIT` via the deferred constraint trigger `ledger_journal_balanced_check` on `ledger_postings`.
- Posting currencies must match their target ledger account currency (`ledger_postings_currency_match`).
- Append-only/immutability triggers block updates/deletes on `ledger_postings` and block deletion or financial-field mutation on `journal_entries` and `transfers`. Database owners can bypass/alter triggers, so this is not tamper-proof audit storage.
- `idempotency_keys` and `journal_entries` references are scoped per user (`user_id` / `owner_user_id`), while legacy `NULL`-owner rows are safely backfilled where unambiguous and still checked on replay.
- `idempotency_keys.expires_at` is retention/archival metadata (7 days) — posted transfer keys are never silently re-executed while their immutable `journal_entries` reference exists.
- Existing databases created before these constraints should apply `database/migrations/004_ledger_hardening.sql`, `database/migrations/005_sessions_and_revocation.sql`, and `database/migrations/006_demo_payments.sql` (idempotent).
- The schema is a development baseline, not a production financial ledger or compliance certification.
