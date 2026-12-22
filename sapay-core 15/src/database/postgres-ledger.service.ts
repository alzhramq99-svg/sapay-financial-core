import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseService } from './database.service';

@Injectable()
export class PostgresLedgerService {
  constructor(private readonly db: DatabaseService) {}

  private normalizeWalletId(value: unknown, fieldName: string): string {
    const normalized = typeof value === 'string'
      ? value.trim().replace(/^ID\s*:\s*/i, '').trim()
      : '';
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (!uuidPattern.test(normalized)) {
      throw new BadRequestException(`${fieldName} must be a valid wallet UUID`);
    }
    return normalized.toLowerCase();
  }

  async createWallet(userId: string, currency: string) {
    const code = typeof currency === 'string' ? currency.trim().toUpperCase() : '';
    if (!/^[A-Z]{3}$/.test(code)) throw new BadRequestException('currency must be a 3-letter code, e.g. SDG');
    return this.db.withTransaction(async (client) => {
      const userResult = await client.query(`SELECT id, status FROM app_users WHERE id = $1`, [userId]);
      if (!userResult.rowCount || userResult.rows[0].status !== 'ACTIVE') throw new NotFoundException('Active user not found');
      const walletResult = await client.query(
        `INSERT INTO wallets (user_id, currency) VALUES ($1, $2) RETURNING id, user_id, currency, status, created_at`,
        [userId, code],
      );
      const wallet = walletResult.rows[0];
      await client.query(`INSERT INTO ledger_accounts (wallet_id, account_code, account_type, currency) VALUES ($1, $2, 'WALLET', $3)`, [wallet.id, `wallet:${wallet.id}`, code]);
      await this.writeAuditLog(client, {
        actorRef: userId,
        action: 'WALLET_CREATED',
        entityType: 'wallet',
        entityId: wallet.id,
        details: { currency: code },
      });
      return { id: wallet.id, ownerId: userId, currency: wallet.currency, status: wallet.status, createdAt: wallet.created_at };
    });
  }

  async listWallets(userId: string) {
    const result = await this.db.query(
      `SELECT w.id, w.user_id AS "ownerId", w.currency, w.status, w.created_at AS "createdAt",
              COALESCE(SUM(CASE WHEN p.side = 'DEBIT' THEN p.amount_minor
                                ELSE -p.amount_minor END), 0)::text AS "balanceMinor"
       FROM wallets w
       LEFT JOIN ledger_accounts a ON a.wallet_id = w.id AND a.account_type = 'WALLET'
       LEFT JOIN ledger_postings p ON p.account_id = a.id
       WHERE w.user_id = $1
       GROUP BY w.id
       ORDER BY w.created_at DESC`, [userId],
    );
    return result.rows;
  }

  async getWallet(walletId: string, userId: string) {
    walletId = this.normalizeWalletId(walletId, 'walletId');
    const result = await this.db.query(
      `SELECT w.id, u.external_ref AS "ownerId", w.currency, w.status,
              w.created_at AS "createdAt",
              COALESCE(SUM(CASE WHEN p.side = 'DEBIT' THEN p.amount_minor
                                ELSE -p.amount_minor END), 0)::text AS "balanceMinor"
       FROM wallets w
       JOIN app_users u ON u.id = w.user_id
       JOIN ledger_accounts a ON a.wallet_id = w.id AND a.account_type = 'WALLET'
       LEFT JOIN ledger_postings p ON p.account_id = a.id
       WHERE w.id = $1 AND w.user_id = $2
       GROUP BY w.id, u.external_ref`,
      [walletId, userId],
    );
    if (!result.rowCount) throw new NotFoundException('Wallet not found');
    return result.rows[0];
  }

  async listJournals(userId: string, limitInput?: number | string) {
    const parsed = typeof limitInput === 'number'
      ? limitInput
      : typeof limitInput === 'string' && /^[0-9]+$/.test(limitInput.trim())
        ? Number(limitInput.trim())
        : 50;
    const limit = Number.isInteger(parsed) && parsed >= 1 ? Math.min(parsed, 200) : 50;
    const result = await this.db.query(
      `SELECT j.id, j.entry_type AS type, j.reference, j.status,
              j.description, j.metadata, j.created_at AS "createdAt",
              COALESCE(json_agg(json_build_object(
                'accountId', p.account_id, 'side', p.side,
                'amountMinor', p.amount_minor::text, 'currency', p.currency,
                'isMine', EXISTS (
                  SELECT 1 FROM wallets mw
                  WHERE mw.id = a.wallet_id AND mw.user_id = $1
                )
              ) ORDER BY p.id) FILTER (WHERE p.id IS NOT NULL), '[]'::json) AS postings
       FROM journal_entries j
       JOIN ledger_postings p ON p.journal_entry_id = j.id
       LEFT JOIN ledger_accounts a ON a.id = p.account_id
       WHERE EXISTS (SELECT 1 FROM wallets w JOIN ledger_accounts wa ON wa.wallet_id = w.id WHERE w.user_id = $1 AND wa.id = p.account_id)
       GROUP BY j.id
       ORDER BY j.created_at DESC
       LIMIT $2`, [userId, limit],
    );
    return result.rows;
  }

  async demoCredit(walletId: string, userId: string, amountInput: string, referenceInput: string) {
    walletId = this.normalizeWalletId(walletId, 'walletId');
    const amount = this.parseAmount(amountInput);
    const reference = typeof referenceInput === 'string' ? referenceInput.trim() : '';
    if (!reference) throw new BadRequestException('reference is required');

    return this.db.withTransaction(async (client) => {
      // Serialize concurrent demo credits sharing the same user + reference.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`demo-credit:${userId}:${reference}`]);
      const walletResult = await client.query(
        `SELECT w.id, w.user_id, w.currency, w.status, a.id AS account_id
         FROM wallets w JOIN ledger_accounts a ON a.wallet_id = w.id AND a.account_type = 'WALLET'
         WHERE w.id = $1 AND w.user_id = $2 FOR UPDATE OF w`,
        [walletId, userId],
      );
      if (!walletResult.rowCount) throw new NotFoundException('Wallet not found');
      const wallet = walletResult.rows[0];
      if (wallet.status !== 'ACTIVE') throw new UnprocessableEntityException('Wallet is not active');

      const existing = await client.query(
        `SELECT j.id, j.metadata, p.amount_minor::text AS amount_minor
         FROM journal_entries j JOIN ledger_postings p ON p.journal_entry_id = j.id
         WHERE j.entry_type = 'DEMO_CREDIT' AND j.reference = $1
           AND (
             j.owner_user_id = $2
             OR (
               j.owner_user_id IS NULL
               AND EXISTS (
                 SELECT 1 FROM wallets w
                 WHERE w.id::text = j.metadata->>'walletId' AND w.user_id = $2
               )
             )
           )
         ORDER BY p.id LIMIT 1`,
        [reference, userId],
      );
      if (existing.rowCount) {
        const row = existing.rows[0];
        if (String(row.metadata?.walletId ?? '').toLowerCase() !== walletId || row.amount_minor !== amount) {
          throw new ConflictException('reference already used with different details');
        }
        return { journalEntryId: row.id, walletId, amountMinor: amount, replay: true };
      }

      const clearing = await this.ensureSystemAccount(client, `demo-issuance:${wallet.currency}`, 'DEMO_ISSUANCE', wallet.currency);
      const journalId = randomUUID();
      await client.query(
        `INSERT INTO journal_entries (id, owner_user_id, entry_type, reference, description, metadata)
         VALUES ($1, $2, 'DEMO_CREDIT', $3, 'Simulated demo funding only', $4::jsonb)`,
        [journalId, userId, reference, JSON.stringify({ walletId, environment: 'demo-only' })],
      );
      await client.query(
        `INSERT INTO ledger_postings (journal_entry_id, account_id, side, amount_minor, currency)
         VALUES ($1, $2, 'DEBIT', $3, $4), ($1, $5, 'CREDIT', $3, $4)`,
        [journalId, wallet.account_id, amount, wallet.currency, clearing.id],
      );
      await this.writeAuditLog(client, {
        actorRef: userId,
        action: 'DEMO_CREDIT_POSTED',
        entityType: 'journal_entry',
        entityId: journalId,
        correlationId: reference,
        details: { walletId, amountMinor: amount, currency: wallet.currency, environment: 'demo-only' },
      });
      return { journalEntryId: journalId, walletId, amountMinor: amount, replay: false };
    });
  }

  async demoPayment(input: {
    walletId: string;
    amountMinor: string;
    kind: string;
    method?: string;
    provider?: string;
    phoneSuffix?: string;
    userId: string;
    idempotencyKey: string;
  }) {
    const walletId = this.normalizeWalletId(input.walletId, 'walletId');
    if (typeof input.idempotencyKey !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.idempotencyKey.trim())) {
      throw new BadRequestException('A demo payment UUID is required');
    }
    const key = 'demo-payment:' + input.userId + ':' + input.idempotencyKey.trim().toLowerCase();
    const amount = this.parseAmount(input.amountMinor);
    if (BigInt(amount) > 250_000n) {
      throw new UnprocessableEntityException('Demo payment exceeds transaction limit');
    }
    const isPos = input.kind === 'pos';
    if (!isPos && !['electricity', 'water', 'telecom', 'internet', 'government', 'education'].includes(input.kind)) {
      throw new BadRequestException('Unknown demo payment kind');
    }
    const method = isPos ? input.method : undefined;
    if (isPos && !['qr', 'nfc', 'number'].includes(method ?? '')) {
      throw new BadRequestException('Unknown demo POS method');
    }
    const provider = isPos ? undefined : typeof input.provider === 'string' ? input.provider.trim() : '';
    if (!isPos && (!provider || provider.length > 120 || /[\u0000-\u001f\u007f]/.test(provider))) {
      throw new BadRequestException('Demo bill provider is invalid');
    }
    const phoneSuffix = input.kind === 'telecom' ? input.phoneSuffix : undefined;
    if (input.kind === 'telecom' && (typeof phoneSuffix !== 'string' || !/^\d{4}$/.test(phoneSuffix))) {
      throw new BadRequestException('Only the four-digit demo phone suffix is expected');
    }

    const type = isPos ? 'DEMO_POS' : 'DEMO_BILL';
    const meta = { walletId, kind: input.kind, provider, method, phoneSuffix, environment: 'demo-only' };
    const fingerprint = createHash('sha256').update(JSON.stringify([type, input.userId, amount, meta])).digest('hex');

    return this.db.withTransaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key]);
      const prior = await client.query(
        `SELECT request_hash, response_body
         FROM idempotency_keys
         WHERE idempotency_key = $2 AND (user_id = $1 OR user_id IS NULL)
         ORDER BY (user_id IS NULL) ASC
         LIMIT 1`,
        [input.userId, key],
      );
      if (prior.rowCount) {
        if (prior.rows[0].request_hash !== fingerprint) {
          throw new ConflictException('Demo payment reference is in use');
        }
        return { ...prior.rows[0].response_body, idempotentReplay: true };
      }

      // Serialize daily payment limits across this user's wallets.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`demo-payments:${input.userId}`]);
      const owned = await client.query(
        `SELECT w.status, w.currency, a.id AS account_id
         FROM wallets w
         JOIN ledger_accounts a ON a.wallet_id = w.id AND a.account_type = 'WALLET'
         WHERE w.id = $1 AND w.user_id = $2 FOR UPDATE OF w`,
        [walletId, input.userId],
      );
      if (!owned.rowCount) throw new NotFoundException('Wallet not found');
      const wallet = owned.rows[0];
      if (wallet.status !== 'ACTIVE' || wallet.currency !== 'SDG') {
        throw new UnprocessableEntityException('An active SDG wallet is required');
      }

      const available = await client.query(
        `SELECT COALESCE(SUM(CASE WHEN side = 'DEBIT' THEN amount_minor ELSE -amount_minor END), 0)::text AS balance
         FROM ledger_postings WHERE account_id = $1`,
        [wallet.account_id],
      );
      const balance = BigInt(available.rows[0].balance);
      if (balance < BigInt(amount)) {
        throw new UnprocessableEntityException('Insufficient balance');
      }

      const daily = await client.query(
        `SELECT COALESCE(SUM(p.amount_minor), 0)::text AS total
         FROM ledger_postings p
         JOIN journal_entries j ON j.id = p.journal_entry_id
         JOIN ledger_accounts a ON a.id = p.account_id
         JOIN wallets w ON w.id = a.wallet_id
         WHERE w.user_id = $1 AND p.side = 'CREDIT' AND j.status = 'POSTED'
           AND j.entry_type IN ('DEMO_BILL', 'DEMO_POS')
           AND (j.created_at AT TIME ZONE 'Africa/Khartoum')::date =
               (transaction_timestamp() AT TIME ZONE 'Africa/Khartoum')::date`,
        [input.userId],
      );
      if (BigInt(daily.rows[0].total) + BigInt(amount) > 500_000n) {
        throw new UnprocessableEntityException('Demo daily payment limit exceeded');
      }

      const clearing = await this.ensureSystemAccount(client, `demo-payment:${type}:${input.userId}`, 'CLEARING', 'SDG');
      const id = randomUUID();
      const remainingMinor = (balance - BigInt(amount)).toString();
      const journal = await client.query(
        `INSERT INTO journal_entries (id, owner_user_id, entry_type, reference, description, metadata)
         VALUES ($1, $2, $3, $4, 'Simulated demo payment only', $5::jsonb)
         RETURNING created_at`,
        [id, input.userId, type, id, JSON.stringify({ ...meta, remainingMinor })],
      );
      await client.query(
        `INSERT INTO ledger_postings (journal_entry_id, account_id, side, amount_minor, currency)
         VALUES ($1, $2, 'CREDIT', $3, 'SDG'), ($1, $4, 'DEBIT', $3, 'SDG')`,
        [id, wallet.account_id, amount, clearing.id],
      );
      const createdAt = journal.rows[0].created_at instanceof Date
        ? journal.rows[0].created_at.toISOString()
        : journal.rows[0].created_at;
      const response = {
        status: 'COMPLETED',
        journalEntryId: id,
        createdAt,
        amountMinor: amount,
        remainingMinor,
        idempotentReplay: false,
      };
      await client.query(
        `INSERT INTO idempotency_keys (user_id, idempotency_key, request_hash, response_status, response_body, expires_at)
         VALUES ($1, $2, $3, 201, $4::jsonb, now() + interval '7 days')`,
        [input.userId, key, fingerprint, JSON.stringify(response)],
      );
      await this.writeAuditLog(client, {
        actorRef: input.userId,
        action: isPos ? 'DEMO_POS_POSTED' : 'DEMO_BILL_POSTED',
        entityType: 'journal_entry',
        entityId: id,
        correlationId: input.idempotencyKey.trim().toLowerCase(),
        details: { walletId, kind: input.kind, amountMinor: amount, currency: 'SDG', ...(method ? { method } : {}), ...(provider ? { provider } : {}) },
      });
      return response;
    });
  }

  async transfer(input: {
    fromWalletId: string; toWalletId: string; amountMinor: string;
    currency: string; idempotencyKey: string; userId: string;
  }) {
    const fromWalletId = this.normalizeWalletId(input.fromWalletId, 'fromWalletId');
    const toWalletId = this.normalizeWalletId(input.toWalletId, 'toWalletId');
    const key = typeof input.idempotencyKey === 'string' ? input.idempotencyKey.trim() : '';
    if (!key) throw new BadRequestException('Idempotency-Key header is required');
    if (key.length > 128) throw new BadRequestException('Idempotency-Key must be at most 128 characters');
    const amount = this.parseAmount(input.amountMinor);
    const currency = typeof input.currency === 'string' ? input.currency.trim().toUpperCase() : '';
    if (!/^[A-Z]{3}$/.test(currency)) throw new BadRequestException('currency must be a 3-letter code');
    const fingerprint = createHash('sha256').update([
      input.userId, fromWalletId, toWalletId, amount, currency,
    ].join('|')).digest('hex');

    return this.db.withTransaction(async (client) => {
      // Serialize requests sharing the same user + idempotency key using a 64-bit hash.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`${input.userId}:${key}`]);
      // Match owned keys and any unbackfilled legacy NULL-owner rows belonging to this user.
      // expires_at is retention/archival metadata only: posted keys never silently re-execute
      // while their journal_entries reference remains in the immutable ledger.
      const prior = await client.query(
        `SELECT request_hash, response_body
         FROM idempotency_keys
         WHERE idempotency_key = $2
           AND (
             user_id = $1
             OR (
               user_id IS NULL
               AND EXISTS (
                 SELECT 1 FROM wallets w
                 WHERE w.id::text = idempotency_keys.response_body->>'fromWalletId' AND w.user_id = $1
               )
             )
           )
         ORDER BY (user_id IS NULL) ASC
         LIMIT 1`,
        [input.userId, key],
      );
      if (prior.rowCount) {
        if (prior.rows[0].request_hash !== fingerprint) {
          throw new ConflictException('Idempotency-Key was already used for a different request');
        }
        return { ...prior.rows[0].response_body, idempotentReplay: true };
      }

      if (fromWalletId === toWalletId) {
        throw new BadRequestException('Source and destination wallets must differ');
      }
      // Stable lock order reduces deadlock risk.
      const ids = [fromWalletId, toWalletId].sort();
      const walletRows = await client.query(
        `SELECT w.id, w.user_id, w.currency, w.status, a.id AS account_id
         FROM wallets w
         JOIN ledger_accounts a ON a.wallet_id = w.id AND a.account_type = 'WALLET'
         WHERE w.id = ANY($1::uuid[])
         ORDER BY w.id FOR UPDATE OF w`,
        [ids],
      );
      if (walletRows.rowCount !== 2) throw new NotFoundException('Source or destination wallet not found');
      const byId = new Map(walletRows.rows.map((w) => [w.id, w]));
      const from = byId.get(fromWalletId)!;
      const to = byId.get(toWalletId)!;
      if (from.user_id !== input.userId) throw new NotFoundException('Source wallet not found');
      if (from.status !== 'ACTIVE' || to.status !== 'ACTIVE') {
        throw new UnprocessableEntityException('Both wallets must be active');
      }
      if (from.currency !== currency || to.currency !== currency) {
        throw new UnprocessableEntityException('Currency mismatch; FX is not supported');
      }

      const balanceResult = await client.query(
        `SELECT COALESCE(SUM(CASE WHEN p.side = 'DEBIT' THEN p.amount_minor
                                  ELSE -p.amount_minor END), 0)::text AS balance
         FROM ledger_postings p WHERE p.account_id = $1`,
        [from.account_id],
      );
      if (BigInt(balanceResult.rows[0].balance) < BigInt(amount)) {
        throw new UnprocessableEntityException('Insufficient balance');
      }

      const journalId = randomUUID();
      const transferId = randomUUID();
      await client.query(
        `INSERT INTO journal_entries (id, owner_user_id, entry_type, reference, description, metadata)
         VALUES ($1, $2, 'TRANSFER', $3, 'Demo wallet-to-wallet transfer', $4::jsonb)`,
        [journalId, input.userId, key, JSON.stringify({ fromWalletId: from.id, toWalletId: to.id, environment: 'demo-only' })],
      );
      await client.query(
        `INSERT INTO ledger_postings (journal_entry_id, account_id, side, amount_minor, currency)
         VALUES ($1, $2, 'CREDIT', $3, $4), ($1, $5, 'DEBIT', $3, $4)`,
        [journalId, from.account_id, amount, currency, to.account_id],
      );
      await client.query(
        `INSERT INTO transfers (id, from_wallet_id, to_wallet_id, amount_minor, currency, status, journal_entry_id)
         VALUES ($1, $2, $3, $4, $5, 'COMPLETED', $6)`,
        [transferId, from.id, to.id, amount, currency, journalId],
      );

      const response = {
        transferId, fromWalletId: from.id, toWalletId: to.id,
        amountMinor: amount, currency, status: 'COMPLETED',
        journalEntryId: journalId, idempotentReplay: false,
      };
      // expires_at marks retention/archival eligibility (pruning only, never silent re-execution).
      await client.query(
        `INSERT INTO idempotency_keys (user_id, idempotency_key, request_hash, response_status, response_body, expires_at)
         VALUES ($1, $2, $3, 201, $4::jsonb, now() + interval '7 days')`,
        [input.userId, key, fingerprint, JSON.stringify(response)],
      );
      await this.writeAuditLog(client, {
        actorRef: input.userId,
        action: 'TRANSFER_COMPLETED',
        entityType: 'transfer',
        entityId: transferId,
        correlationId: key,
        details: { fromWalletId: from.id, toWalletId: to.id, amountMinor: amount, currency, journalEntryId: journalId },
      });
      return response;
    });
  }

  private async writeAuditLog(client: any, entry: {
    actorRef: string;
    action: string;
    entityType: string;
    entityId: string;
    correlationId?: string;
    details: Record<string, string>;
  }): Promise<void> {
    await client.query(
      `INSERT INTO audit_logs (actor_ref, action, entity_type, entity_id, correlation_id, details)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
      [
        entry.actorRef,
        entry.action,
        entry.entityType,
        entry.entityId,
        entry.correlationId ?? null,
        JSON.stringify(entry.details),
      ],
    );
  }

  private async ensureSystemAccount(client: any, code: string, type: string, currency: string) {
    const result = await client.query(
      `INSERT INTO ledger_accounts (account_code, account_type, currency)
       VALUES ($1, $2, $3)
       ON CONFLICT (account_code) DO UPDATE SET account_code = EXCLUDED.account_code
       RETURNING id`,
      [code, type, currency],
    );
    return result.rows[0];
  }

  private parseAmount(value: string): string {
    if (typeof value !== 'string' || !/^[0-9]+$/.test(value)) {
      throw new BadRequestException('amountMinor must be a positive integer string');
    }
    const amount = BigInt(value);
    if (amount <= 0n) throw new BadRequestException('amountMinor must be greater than zero');
    if (amount > 9_000_000_000_000_000_000n) throw new BadRequestException('amountMinor exceeds demo limit');
    return amount.toString();
  }
}
