import { BadRequestException, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../src/database/database.service';
import { PostgresLedgerService } from '../src/database/postgres-ledger.service';

describe('PostgresLedgerService transfer wallet IDs', () => {
  const fromId = 'bbf20e21-fdea-4053-a0a9-2d03b277e9f9';
  const toId = '4c6a9c0d-4f2a-4a1b-8c3d-2a6e5d7f8b90';
  const walletQuery = jest.fn();
  const query = jest.fn(async (sql: string) => {
    if (sql.includes('SELECT request_hash')) return { rowCount: 0, rows: [] } as any;
    if (sql.includes('SELECT w.id, w.user_id')) return walletQuery(sql);
    return { rowCount: 0, rows: [] } as any;
  });
  const database = {
    withTransaction: jest.fn(async (work: (client: any) => Promise<unknown>) => work({ query })),
  } as unknown as DatabaseService;
  const service = new PostgresLedgerService(database);

  beforeEach(() => {
    jest.clearAllMocks();
    walletQuery.mockResolvedValue({ rowCount: 0, rows: [] });
  });

  it('normalizes a copied ID: UUID before sending it to PostgreSQL', async () => {
    await expect(service.transfer({
      fromWalletId: `ID: ${fromId}`,
      toWalletId: toId,
      amountMinor: '10',
      currency: 'SDG',
      idempotencyKey: 'uuid-normalization-test',
      userId: 'user-id',
    })).rejects.toBeInstanceOf(NotFoundException);

    expect(walletQuery).toHaveBeenCalledTimes(1);
    expect(walletQuery.mock.calls[0][0]).toContain('ANY($1::uuid[])');
    expect(query).toHaveBeenCalledWith(expect.stringContaining('pg_advisory_xact_lock(hashtextextended($1, 0))'), ['user-id:uuid-normalization-test']);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('WHERE user_id = $1 AND idempotency_key = $2'),
      ['user-id', 'uuid-normalization-test'],
    );
  });

  it('rejects a non-UUID wallet ID before opening a database transaction', async () => {
    await expect(service.transfer({
      fromWalletId: `ID: ${fromId}`,
      toWalletId: 'not-a-uuid',
      amountMinor: '10',
      currency: 'SDG',
      idempotencyKey: 'invalid-uuid-test',
      userId: 'user-id',
    })).rejects.toBeInstanceOf(BadRequestException);

    expect(database.withTransaction).not.toHaveBeenCalled();
  });
});

describe('PostgresLedgerService listJournals pagination', () => {
  const query = jest.fn(async () => ({ rows: [] }));
  const database = { query } as unknown as DatabaseService;
  const service = new PostgresLedgerService(database);

  beforeEach(() => { jest.clearAllMocks(); });

  it.each([
    [undefined, 50],
    ['25', 25],
    [10, 10],
    ['999', 200],
    ['0', 50],
    ['-5', 50],
    ['not-a-number', 50],
  ])('applies safe LIMIT for input %p -> %p', async (input, expectedLimit) => {
    await service.listJournals('user-id', input as any);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('LIMIT $2'), ['user-id', expectedLimit]);
  });
});

describe('PostgresLedgerService audit logging, scoping, and N+1 balance loading', () => {
  const walletId = 'bbf20e21-fdea-4053-a0a9-2d03b277e9f9';
  const toWalletId = '4c6a9c0d-4f2a-4a1b-8c3d-2a6e5d7f8b90';

  it('writes a WALLET_CREATED audit log atomically in createWallet', async () => {
    const query = jest.fn<Promise<any>, [string, unknown[]?]>(async (sql) => {
      if (sql.includes('SELECT id, status FROM app_users')) return { rowCount: 1, rows: [{ id: 'user-1', status: 'ACTIVE' }] };
      if (sql.includes('INSERT INTO wallets')) return { rowCount: 1, rows: [{ id: walletId, user_id: 'user-1', currency: 'SDG', status: 'ACTIVE', created_at: '2026-01-01T00:00:00Z' }] };
      return { rowCount: 1, rows: [] };
    });
    const service = new PostgresLedgerService({
      withTransaction: async (work: (c: any) => Promise<unknown>) => work({ query }),
    } as unknown as DatabaseService);

    await service.createWallet('user-1', 'SDG');

    const auditCall = query.mock.calls.find(([sql]) => sql.includes('INSERT INTO audit_logs'));
    expect(auditCall).toBeDefined();
    expect(auditCall?.[1]).toEqual(expect.arrayContaining(['user-1', 'WALLET_CREATED', 'wallet', walletId]));
  });

  it('returns balanceMinor directly from listWallets in a single query', async () => {
    const query = jest.fn<Promise<any>, [string, unknown[]?]>(async () => ({
      rows: [{ id: walletId, ownerId: 'user-1', currency: 'SDG', status: 'ACTIVE', createdAt: '2026-01-01T00:00:00Z', balanceMinor: '1500' }],
    }));
    const service = new PostgresLedgerService({ query } as unknown as DatabaseService);

    const wallets = await service.listWallets('user-1');

    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0]?.[0]).toContain('"balanceMinor"');
    expect(wallets[0]).toMatchObject({ id: walletId, balanceMinor: '1500' });
  });

  it('scopes demoCredit references by userId, locks concurrently, and writes DEMO_CREDIT_POSTED audit log', async () => {
    const query = jest.fn<Promise<any>, [string, unknown[]?]>(async (sql) => {
      if (sql.includes('FROM wallets w JOIN ledger_accounts')) return { rowCount: 1, rows: [{ id: walletId, user_id: 'user-1', currency: 'SDG', status: 'ACTIVE', account_id: 'acct-1' }] };
      if (sql.includes("entry_type = 'DEMO_CREDIT'")) return { rowCount: 0, rows: [] };
      if (sql.includes('INSERT INTO ledger_accounts')) return { rowCount: 1, rows: [{ id: 'acct-clearing' }] };
      return { rowCount: 1, rows: [] };
    });
    const service = new PostgresLedgerService({
      withTransaction: async (work: (c: any) => Promise<unknown>) => work({ query }),
    } as unknown as DatabaseService);

    await service.demoCredit(walletId, 'user-1', '500', 'demo-credit-001');

    expect(query).toHaveBeenCalledWith(expect.stringContaining('pg_advisory_xact_lock(hashtextextended($1, 0))'), ['demo-credit:user-1:demo-credit-001']);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('j.owner_user_id = $2'), ['demo-credit-001', 'user-1']);
    const auditCall = query.mock.calls.find(([sql]) => sql.includes('INSERT INTO audit_logs'));
    expect(auditCall).toBeDefined();
    expect(auditCall?.[1]?.[1]).toBe('DEMO_CREDIT_POSTED');
  });

  it('sets expires_at on idempotency_keys and writes TRANSFER_COMPLETED audit log in transfer', async () => {
    const query = jest.fn<Promise<any>, [string, unknown[]?]>(async (sql) => {
      if (sql.includes('SELECT request_hash')) return { rowCount: 0, rows: [] };
      if (sql.includes('SELECT w.id, w.user_id')) {
        return {
          rowCount: 2,
          rows: [
            { id: walletId, user_id: 'user-1', currency: 'SDG', status: 'ACTIVE', account_id: 'acct-from' },
            { id: toWalletId, user_id: 'user-2', currency: 'SDG', status: 'ACTIVE', account_id: 'acct-to' },
          ],
        };
      }
      if (sql.includes('AS balance')) return { rowCount: 1, rows: [{ balance: '1000' }] };
      return { rowCount: 1, rows: [] };
    });
    const service = new PostgresLedgerService({
      withTransaction: async (work: (c: any) => Promise<unknown>) => work({ query }),
    } as unknown as DatabaseService);

    const res = await service.transfer({
      fromWalletId: walletId,
      toWalletId,
      amountMinor: '250',
      currency: 'SDG',
      idempotencyKey: 'tx-1',
      userId: 'user-1',
    });

    expect(res.status).toBe('COMPLETED');
    const idemInsert = query.mock.calls.find(([sql]) => sql.includes('INSERT INTO idempotency_keys'));
    expect(idemInsert).toBeDefined();
    expect(idemInsert?.[0]).toContain("interval '7 days'");
    expect(idemInsert?.[1]?.[0]).toBe('user-1');
    const auditCall = query.mock.calls.find(([sql]) => sql.includes('INSERT INTO audit_logs'));
    expect(auditCall).toBeDefined();
    expect(auditCall?.[1]?.[1]).toBe('TRANSFER_COMPLETED');
    expect(auditCall?.[1]?.[3]).toBe(res.transferId);
  });
});
