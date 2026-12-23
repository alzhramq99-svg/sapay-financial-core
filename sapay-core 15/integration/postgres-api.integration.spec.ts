import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Client } from 'pg';

process.env.AUTH_TOKEN_SECRET = process.env.AUTH_TOKEN_SECRET || 'integration-only-secret-key-at-least-32-chars';
const integrationDatabaseUrl = requireIntegrationDatabaseUrl();

function requireIntegrationDatabaseUrl(value = process.env.DATABASE_URL): string {
  const expectedPassword = process.env.TEST_POSTGRES_PASSWORD;
  if (!value || !expectedPassword) {
    throw new Error('Integration tests require DATABASE_URL and TEST_POSTGRES_PASSWORD.');
  }

  let parsed: URL;
  let decodedPassword: string;
  try {
    parsed = new URL(value);
    decodedPassword = decodeURIComponent(parsed.password);
  } catch {
    throw new Error('Integration test DATABASE_URL is invalid; refusing to connect.');
  }

  const isTestDatabase =
    parsed.protocol === 'postgresql:' &&
    parsed.hostname === '127.0.0.1' &&
    parsed.port === '5433' &&
    parsed.username === 'sapay_test' &&
    parsed.pathname === '/sapay_integration_test' &&
    !parsed.search &&
    !parsed.hash &&
    decodedPassword === expectedPassword;

  if (!isTestDatabase) {
    throw new Error('DATABASE_URL must target only the isolated local integration-test database.');
  }

  return value;
}

async function verifyIntegrationDatabaseIdentity(connectionString: string): Promise<void> {
  const client = new Client({
    connectionString,
    connectionTimeoutMillis: 5000,
  });
  let verificationError: Error | undefined;

  try {
    await client.connect();
    const result = await client.query<{ database_name: string }>(
      'SELECT current_database() AS database_name',
    );
    if (result.rows[0]?.database_name !== 'sapay_integration_test') {
      verificationError = new Error(
        'Connected PostgreSQL database is not sapay_integration_test; refusing to run integration tests.',
      );
    }
  } catch {
    verificationError = new Error(
      'Could not verify the integration-test PostgreSQL database; refusing to run integration tests.',
    );
  } finally {
    try {
      await client.end();
    } catch {
      verificationError = new Error(
        'Could not safely close the PostgreSQL identity-check connection; refusing to run integration tests.',
      );
    }
  }

  if (verificationError) throw verificationError;
}

async function createIntegrationApplication(connectionString: string): Promise<INestApplication> {
  const validatedConnectionString = requireIntegrationDatabaseUrl(connectionString);
  await verifyIntegrationDatabaseIdentity(validatedConnectionString);
  process.env.DATABASE_URL = validatedConnectionString;
  const { AppModule } = await import('../src/app.module');
  return NestFactory.create(AppModule);
}

describe('Integration database guard', () => {
  it('rejects sapay_demo before creating the NestJS application', async () => {
    const demoDatabaseUrl = new URL(integrationDatabaseUrl);
    demoDatabaseUrl.pathname = '/sapay_demo';
    const createApplication = jest.spyOn(NestFactory, 'create');

    try {
      await expect(createIntegrationApplication(demoDatabaseUrl.toString())).rejects.toThrow(
        'DATABASE_URL must target only the isolated local integration-test database.',
      );
      expect(createApplication).not.toHaveBeenCalled();
    } finally {
      createApplication.mockRestore();
    }
  });
});

describe('PostgreSQL API integration (isolated test database only)', () => {
  let app: INestApplication | undefined;
  let baseUrl: string;
  let accessToken: string;

  beforeAll(async () => {
    app = await createIntegrationApplication(integrationDatabaseUrl);
    app.setGlobalPrefix('api');
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
    const registration = await fetch(`${baseUrl}/api/auth/register`, { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({email:`integration-${randomUUID()}@example.test`,password:'integration-password-2026'}) });
    expect(registration.status).toBe(201);
    accessToken = (await registration.json() as {accessToken:string}).accessToken;
  });

  afterAll(async () => {
    await app?.close();
  });

  async function requestJson(path: string, init?: RequestInit) {
    const headers = new Headers(init?.headers);
    if (accessToken && !headers.has('authorization')) headers.set('authorization', `Bearer ${accessToken}`);
    const response = await fetch(`${baseUrl}/api${path}`, { ...init, headers });
    const body = await response.json() as Record<string, unknown>;
    return { response, body };
  }

  async function createWallet(ownerId: string) {
    const { response, body } = await requestJson('/demo/wallets', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ currency: 'SDG' }),
    });
    expect(response.status).toBe(201);
    expect(typeof body.id).toBe('string');
    return body.id as string;
  }

  async function getBalance(walletId: string): Promise<string> {
    const { response, body } = await requestJson(`/demo/wallets/${walletId}`);
    expect(response.status).toBe(200);
    return body.balanceMinor as string;
  }

  async function submitTransfer(input: {
    fromWalletId: string;
    toWalletId: string;
    amountMinor: string;
    idempotencyKey: string;
  }) {
    return requestJson('/transfers', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': input.idempotencyKey,
      },
      body: JSON.stringify({
        fromWalletId: input.fromWalletId,
        toWalletId: input.toWalletId,
        amountMinor: input.amountMinor,
        currency: 'SDG',
      }),
    });
  }

  it('accepts a copied wallet ID with its visible ID: label and rejects malformed UUIDs cleanly', async () => {
    const runId = randomUUID();
    const fromWalletId = await createWallet(`integration-id-prefix-from-${runId}`);
    const toWalletId = await createWallet(`integration-id-prefix-to-${runId}`);

    const credit = await requestJson(`/demo/wallets/${fromWalletId}/credit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amountMinor: '1000', reference: `integration-id-prefix-credit-${runId}` }),
    });
    expect(credit.response.status).toBe(201);

    const prefixedTransfer = await submitTransfer({
      fromWalletId: `ID: ${fromWalletId}`,
      toWalletId: `ID: ${toWalletId}`,
      amountMinor: '250',
      idempotencyKey: `integration-id-prefix-transfer-${runId}`,
    });
    expect(prefixedTransfer.response.status).toBe(201);
    await expect(getBalance(fromWalletId)).resolves.toBe('750');
    await expect(getBalance(toWalletId)).resolves.toBe('250');

    const malformed = await submitTransfer({
      fromWalletId,
      toWalletId: 'ID: not-a-uuid',
      amountMinor: '1',
      idempotencyKey: `integration-invalid-uuid-${runId}`,
    });
    expect(malformed.response.status).toBe(400);
    expect(String(malformed.body.message)).toContain('toWalletId must be a valid wallet UUID');
  });

  it('creates PostgreSQL wallets and transfers through the API with persisted balances', async () => {
    const runId = randomUUID();
    const fromWalletId = await createWallet(`integration-from-${runId}`);
    const toWalletId = await createWallet(`integration-to-${runId}`);

    const credit = await requestJson(`/demo/wallets/${fromWalletId}/credit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amountMinor: '10000', reference: `integration-credit-${runId}` }),
    });
    expect(credit.response.status).toBe(201);

    const transfer = await requestJson('/transfers', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': `integration-transfer-${runId}`,
      },
      body: JSON.stringify({
        fromWalletId,
        toWalletId,
        amountMinor: '2500',
        currency: 'SDG',
      }),
    });
    expect(transfer.response.status).toBe(201);
    expect(transfer.body.status).toBe('COMPLETED');
    expect(transfer.body.idempotentReplay).toBe(false);
    await expect(getBalance(fromWalletId)).resolves.toBe('7500');
    await expect(getBalance(toWalletId)).resolves.toBe('2500');
  });

  it('rejects an underfunded PostgreSQL API transfer without changing balances', async () => {
    const runId = randomUUID();
    const fromWalletId = await createWallet(`integration-empty-${runId}`);
    const toWalletId = await createWallet(`integration-recipient-${runId}`);

    const transfer = await requestJson('/transfers', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': `integration-insufficient-${runId}`,
      },
      body: JSON.stringify({
        fromWalletId,
        toWalletId,
        amountMinor: '1',
        currency: 'SDG',
      }),
    });
    expect(transfer.response.status).toBe(422);
    await expect(getBalance(fromWalletId)).resolves.toBe('0');
    await expect(getBalance(toWalletId)).resolves.toBe('0');
  });

  it('rejects concurrent transfers whose combined amount exceeds the source balance', async () => {
    const runId = randomUUID();
    const fromWalletId = await createWallet(`integration-concurrent-from-${runId}`);
    const firstToWalletId = await createWallet(`integration-concurrent-to-1-${runId}`);
    const secondToWalletId = await createWallet(`integration-concurrent-to-2-${runId}`);

    const credit = await requestJson(`/demo/wallets/${fromWalletId}/credit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amountMinor: '1000', reference: `integration-concurrent-credit-${runId}` }),
    });
    expect(credit.response.status).toBe(201);

    const results = await Promise.all([
      submitTransfer({
        fromWalletId,
        toWalletId: firstToWalletId,
        amountMinor: '600',
        idempotencyKey: `integration-concurrent-1-${runId}`,
      }),
      submitTransfer({
        fromWalletId,
        toWalletId: secondToWalletId,
        amountMinor: '600',
        idempotencyKey: `integration-concurrent-2-${runId}`,
      }),
    ]);

    expect(results.map(({ response }) => response.status).sort()).toEqual([201, 422]);
    await expect(getBalance(fromWalletId)).resolves.toBe('400');
    await expect(getBalance(firstToWalletId)).resolves.toBe(
      results[0].response.status === 201 ? '600' : '0',
    );
    await expect(getBalance(secondToWalletId)).resolves.toBe(
      results[1].response.status === 201 ? '600' : '0',
    );
  });

  it('replays the same transfer idempotently without debiting twice', async () => {
    const runId = randomUUID();
    const fromWalletId = await createWallet(`integration-replay-from-${runId}`);
    const toWalletId = await createWallet(`integration-replay-to-${runId}`);
    const idempotencyKey = `integration-replay-${runId}`;

    const credit = await requestJson(`/demo/wallets/${fromWalletId}/credit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amountMinor: '1000', reference: `integration-replay-credit-${runId}` }),
    });
    expect(credit.response.status).toBe(201);

    const input = { fromWalletId, toWalletId, amountMinor: '400', idempotencyKey };
    const first = await submitTransfer(input);
    const replay = await submitTransfer(input);

    expect(first.response.status).toBe(201);
    expect(first.body.idempotentReplay).toBe(false);
    expect(replay.response.status).toBe(201);
    expect(replay.body.idempotentReplay).toBe(true);
    expect(replay.body.transferId).toBe(first.body.transferId);
    await expect(getBalance(fromWalletId)).resolves.toBe('600');
    await expect(getBalance(toWalletId)).resolves.toBe('400');
  });

  it('rejects reuse of an idempotency key with a different amount', async () => {
    const runId = randomUUID();
    const fromWalletId = await createWallet(`integration-amount-mismatch-from-${runId}`);
    const toWalletId = await createWallet(`integration-amount-mismatch-to-${runId}`);
    const idempotencyKey = `integration-amount-mismatch-${runId}`;

    const credit = await requestJson(`/demo/wallets/${fromWalletId}/credit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amountMinor: '1000', reference: `integration-amount-credit-${runId}` }),
    });
    expect(credit.response.status).toBe(201);

    const first = await submitTransfer({
      fromWalletId, toWalletId, amountMinor: '400', idempotencyKey,
    });
    const conflicting = await submitTransfer({
      fromWalletId, toWalletId, amountMinor: '500', idempotencyKey,
    });

    expect(first.response.status).toBe(201);
    expect(conflicting.response.status).toBe(409);
    await expect(getBalance(fromWalletId)).resolves.toBe('600');
    await expect(getBalance(toWalletId)).resolves.toBe('400');
  });

  it('rejects reuse of an idempotency key with a different recipient', async () => {
    const runId = randomUUID();
    const fromWalletId = await createWallet(`integration-recipient-mismatch-from-${runId}`);
    const firstToWalletId = await createWallet(`integration-recipient-mismatch-to-1-${runId}`);
    const differentToWalletId = await createWallet(`integration-recipient-mismatch-to-2-${runId}`);
    const idempotencyKey = `integration-recipient-mismatch-${runId}`;

    const credit = await requestJson(`/demo/wallets/${fromWalletId}/credit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amountMinor: '1000', reference: `integration-recipient-credit-${runId}` }),
    });
    expect(credit.response.status).toBe(201);

    const first = await submitTransfer({
      fromWalletId, toWalletId: firstToWalletId, amountMinor: '400', idempotencyKey,
    });
    const conflicting = await submitTransfer({
      fromWalletId, toWalletId: differentToWalletId, amountMinor: '400', idempotencyKey,
    });

    expect(first.response.status).toBe(201);
    expect(conflicting.response.status).toBe(409);
    await expect(getBalance(fromWalletId)).resolves.toBe('600');
    await expect(getBalance(firstToWalletId)).resolves.toBe('400');
    await expect(getBalance(differentToWalletId)).resolves.toBe('0');
  });

  it('rejects zero, negative, and fractional amounts without changing balances', async () => {
    const runId = randomUUID();
    const fromWalletId = await createWallet(`integration-invalid-amount-from-${runId}`);
    const toWalletId = await createWallet(`integration-invalid-amount-to-${runId}`);

    const credit = await requestJson(`/demo/wallets/${fromWalletId}/credit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amountMinor: '1000', reference: `integration-invalid-credit-${runId}` }),
    });
    expect(credit.response.status).toBe(201);

    for (const [label, amountMinor] of [
      ['zero', '0'],
      ['negative', '-1'],
      ['fractional', '1.5'],
    ] as const) {
      const beforeFrom = await getBalance(fromWalletId);
      const beforeTo = await getBalance(toWalletId);
      const result = await submitTransfer({
        fromWalletId,
        toWalletId,
        amountMinor,
        idempotencyKey: `integration-invalid-${label}-${runId}`,
      });

      expect(result.response.status).toBe(400);
      await expect(getBalance(fromWalletId)).resolves.toBe(beforeFrom);
      await expect(getBalance(toWalletId)).resolves.toBe(beforeTo);
    }

    await expect(getBalance(fromWalletId)).resolves.toBe('1000');
    await expect(getBalance(toWalletId)).resolves.toBe('0');
  });
  it('requires a valid bearer token and prevents cross-user wallet access', async () => {
    const runId = randomUUID();
    const walletId = await createWallet(`auth-owner-${runId}`);
    const noToken = await fetch(`${baseUrl}/api/demo/wallets`);
    expect(noToken.status).toBe(401);
    const second = await fetch(`${baseUrl}/api/auth/register`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:`other-${runId}@example.test`,password:'another-secure-password-2026'})});
    expect(second.status).toBe(201);
    const otherToken = (await second.json() as {accessToken:string}).accessToken;
    const login = await fetch(`${baseUrl}/api/auth/login`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:`other-${runId}@example.test`,password:'another-secure-password-2026'})});
    expect(login.status).toBe(201);
    const loggedInToken = (await login.json() as {accessToken:string}).accessToken;
    const stolen = await fetch(`${baseUrl}/api/demo/wallets/${walletId}`, {headers:{authorization:`Bearer ${loggedInToken}`}});
    expect(stolen.status).toBe(404);
    const otherWalletResponse = await fetch(`${baseUrl}/api/demo/wallets`, {method:'POST',headers:{authorization:`Bearer ${otherToken}`,'content-type':'application/json'},body:JSON.stringify({currency:'SDG'})});
    expect(otherWalletResponse.status).toBe(201);
    const otherWalletId = (await otherWalletResponse.json() as {id:string}).id;
    const unauthorizedTransfer = await fetch(`${baseUrl}/api/transfers`, {method:'POST',headers:{authorization:`Bearer ${otherToken}`,'content-type':'application/json','idempotency-key':`cross-owner-${runId}`},body:JSON.stringify({fromWalletId:walletId,toWalletId:otherWalletId,amountMinor:'1',currency:'SDG'})});
    expect(unauthorizedTransfer.status).toBe(404);
    const invalidToken = await fetch(`${baseUrl}/api/demo/wallets`, {headers:{authorization:'Bearer invalid.token.value'}});
    expect(invalidToken.status).toBe(401);
  });

  it('rate limits repeated login attempts for one account without blocking registration', async () => {
    const attempts = await Promise.all(Array.from({length:6}, () => fetch(`${baseUrl}/api/auth/login?probe=rate-limit-test`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'nobody@example.test',password:'wrong-password'})})));
    expect(attempts.slice(0,5).every(r => r.status === 401)).toBe(true);
    expect(attempts[5]!.status).toBe(429);
    const body = await attempts[5]!.json() as {code:string;retryAfterSeconds:number};
    expect(body.code).toBe('RATE_LIMITED');
    expect(body.retryAfterSeconds).toBeGreaterThan(0);
    const register = await fetch(`${baseUrl}/api/auth/register`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:`after-limit-${randomUUID()}@example.test`,password:'another-secure-password-2026'})});
    expect(register.status).toBe(201);
  });

  it('isolates demoCredit references and transfer idempotency keys per user and writes audit logs', async () => {
    const runId = randomUUID();
    const sharedRef = `shared-demo-credit-${runId}`;
    const sharedKey = `shared-transfer-key-${runId}`;

    const otherReg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: `iso-${runId}@example.test`, password: 'isolated-password-2026' }),
    });
    expect(otherReg.status).toBe(201);
    const otherToken = (await otherReg.json() as { accessToken: string }).accessToken;

    const w1a = await createWallet(`iso-1a-${runId}`);
    const w1b = await createWallet(`iso-1b-${runId}`);
    const w2aRes = await fetch(`${baseUrl}/api/demo/wallets`, {
      method: 'POST',
      headers: { authorization: `Bearer ${otherToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ currency: 'SDG' }),
    });
    const w2bRes = await fetch(`${baseUrl}/api/demo/wallets`, {
      method: 'POST',
      headers: { authorization: `Bearer ${otherToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ currency: 'SDG' }),
    });
    const w2a = (await w2aRes.json() as { id: string }).id;
    const w2b = (await w2bRes.json() as { id: string }).id;

    // Both users can use the exact same demoCredit reference without colliding.
    const c1 = await requestJson(`/demo/wallets/${w1a}/credit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amountMinor: '500', reference: sharedRef }),
    });
    const c2Res = await fetch(`${baseUrl}/api/demo/wallets/${w2a}/credit`, {
      method: 'POST',
      headers: { authorization: `Bearer ${otherToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ amountMinor: '700', reference: sharedRef }),
    });
    expect(c1.response.status).toBe(201);
    expect(c2Res.status).toBe(201);

    // Both users can use the exact same Idempotency-Key without colliding.
    const t1 = await submitTransfer({ fromWalletId: w1a, toWalletId: w1b, amountMinor: '100', idempotencyKey: sharedKey });
    const t2Res = await fetch(`${baseUrl}/api/transfers`, {
      method: 'POST',
      headers: { authorization: `Bearer ${otherToken}`, 'content-type': 'application/json', 'idempotency-key': sharedKey },
      body: JSON.stringify({ fromWalletId: w2a, toWalletId: w2b, amountMinor: '200', currency: 'SDG' }),
    });
    expect(t1.response.status).toBe(201);
    expect(t2Res.status).toBe(201);

    // listWallets returns balanceMinor directly without N+1 calls.
    const list = await requestJson('/demo/wallets');
    expect(list.response.status).toBe(200);
    const listedWallets = list.body as unknown as Array<{ id: string; balanceMinor: string }>;
    expect(listedWallets.find((w) => w.id === w1a)?.balanceMinor).toBe('400');
    expect(listedWallets.find((w) => w.id === w1b)?.balanceMinor).toBe('100');

    // Verify DB-level triggers and audit logs directly.
    const pg = new Client({ connectionString: integrationDatabaseUrl, connectionTimeoutMillis: 5000 });
    await pg.connect();
    try {
      const audits = await pg.query<{ action: string }>(
        `SELECT action FROM audit_logs WHERE entity_id = ANY($1::text[])`,
        [[w1a, t1.body.transferId as string]],
      );
      expect(audits.rows.map((r) => r.action)).toEqual(expect.arrayContaining(['WALLET_CREATED', 'TRANSFER_COMPLETED']));

      // Unbalanced journal must be rejected at COMMIT by ledger_journal_balanced_check.
      await pg.query('BEGIN');
      const acctRow = await pg.query<{ id: string }>(`SELECT id FROM ledger_accounts WHERE wallet_id = $1`, [w1a]);
      const badJournalId = randomUUID();
      await pg.query(
        `INSERT INTO journal_entries (id, entry_type, reference) VALUES ($1, 'TRANSFER', $2)`,
        [badJournalId, `unbalanced-${runId}`],
      );
      await pg.query(
        `INSERT INTO ledger_postings (journal_entry_id, account_id, side, amount_minor, currency) VALUES ($1, $2, 'DEBIT', 50, 'SDG')`,
        [badJournalId, acctRow.rows[0]!.id],
      );
      await expect(pg.query('COMMIT')).rejects.toThrow(/unbalanced/i);
      await pg.query('ROLLBACK');
    } finally {
      await pg.end();
    }
  });

  it('rotates refresh tokens, revokes family on reuse, and revokes sessions on logout and password reset', async () => {
    const runId = randomUUID();
    const email = `session-${runId}@example.test`;
    const reg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password: 'initial-password-2026' }),
    });
    expect(reg.status).toBe(201);
    const first = await reg.json() as { user: { id: string }; accessToken: string; refreshToken: string };
    expect(typeof first.refreshToken).toBe('string');

    // Refresh rotates tokens and immediately invalidates the old access token.
    const rotatedRes = await fetch(`${baseUrl}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken: first.refreshToken }),
    });
    expect(rotatedRes.status).toBe(200);
    const rotated = await rotatedRes.json() as { accessToken: string; refreshToken: string };
    expect(rotated.refreshToken).not.toBe(first.refreshToken);

    const oldAccess = await fetch(`${baseUrl}/api/demo/wallets`, {
      headers: { authorization: `Bearer ${first.accessToken}` },
    });
    expect(oldAccess.status).toBe(401);

    const newAccess = await fetch(`${baseUrl}/api/demo/wallets`, {
      headers: { authorization: `Bearer ${rotated.accessToken}` },
    });
    expect(newAccess.status).toBe(200);

    // Replaying the old rotated refresh token revokes the entire session family.
    const replayRes = await fetch(`${baseUrl}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken: first.refreshToken }),
    });
    expect(replayRes.status).toBe(401);
    const afterReuse = await fetch(`${baseUrl}/api/demo/wallets`, {
      headers: { authorization: `Bearer ${rotated.accessToken}` },
    });
    expect(afterReuse.status).toBe(401);

    // Logout immediately revokes both access and refresh tokens.
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password: 'initial-password-2026' }),
    });
    expect(loginRes.status).toBe(201);
    const loggedIn = await loginRes.json() as { accessToken: string; refreshToken: string };
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { authorization: `Bearer ${loggedIn.accessToken}` },
    });
    expect(logoutRes.status).toBe(200);
    expect((await fetch(`${baseUrl}/api/demo/wallets`, { headers: { authorization: `Bearer ${loggedIn.accessToken}` } })).status).toBe(401);
    expect((await fetch(`${baseUrl}/api/auth/refresh`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refreshToken: loggedIn.refreshToken }) })).status).toBe(401);

    // Password reset revokes all active sessions immediately.
    const login2 = await (await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password: 'initial-password-2026' }),
    })).json() as { accessToken: string; refreshToken: string };
    const resetCode = 'R'.repeat(43);
    const { createHash } = await import('node:crypto');
    const resetHash = createHash('sha256').update(resetCode, 'utf8').digest('hex');
    const pg = new Client({ connectionString: integrationDatabaseUrl, connectionTimeoutMillis: 5000 });
    await pg.connect();
    try {
      await pg.query(
        `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, now() + interval '15 minutes')`,
        [first.user.id, resetHash],
      );
    } finally {
      await pg.end();
    }
    const confirmRes = await fetch(`${baseUrl}/api/auth/password-reset/confirm`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: resetCode, password: 'updated-password-2026' }),
    });
    expect(confirmRes.status).toBe(200);
    expect((await fetch(`${baseUrl}/api/demo/wallets`, { headers: { authorization: `Bearer ${login2.accessToken}` } })).status).toBe(401);
    expect((await fetch(`${baseUrl}/api/auth/refresh`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refreshToken: login2.refreshToken }) })).status).toBe(401);

    // Logout using only refreshToken (simulating expired access token) still revokes the session.
    const login3 = await (await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password: 'updated-password-2026' }),
    })).json() as { accessToken: string; refreshToken: string };
    const logoutByRefresh = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken: login3.refreshToken }),
    });
    expect(logoutByRefresh.status).toBe(200);
    expect((await fetch(`${baseUrl}/api/demo/wallets`, { headers: { authorization: `Bearer ${login3.accessToken}` } })).status).toBe(401);
    expect((await fetch(`${baseUrl}/api/auth/refresh`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refreshToken: login3.refreshToken }) })).status).toBe(401);

    // Session family past 90-day absolute cap cannot refresh.
    const login4 = await (await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password: 'updated-password-2026' }),
    })).json() as { accessToken: string; refreshToken: string };
    const pgCheck = new Client({ connectionString: integrationDatabaseUrl, connectionTimeoutMillis: 5000 });
    await pgCheck.connect();
    try {
      const hash4 = createHash('sha256').update(login4.refreshToken, 'utf8').digest('hex');
      await pgCheck.query(
        `UPDATE user_sessions SET family_created_at = now() - interval '91 days' WHERE refresh_token_hash = $1`,
        [hash4],
      );
      const expiredFamilyRefresh = await fetch(`${baseUrl}/api/auth/refresh`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ refreshToken: login4.refreshToken }),
      });
      expect(expiredFamilyRefresh.status).toBe(401);
      const reasonRow = await pgCheck.query<{ revoked_reason: string }>(
        `SELECT revoked_reason FROM user_sessions WHERE refresh_token_hash = $1`,
        [hash4],
      );
      expect(reasonRow.rows[0]?.revoked_reason).toBe('MAX_LIFETIME_EXCEEDED');

      // COMPLETED transfer must not transition to FAILED.
      const anyTransfer = await pgCheck.query<{ id: string }>(`SELECT id FROM transfers WHERE status = 'COMPLETED' LIMIT 1`);
      expect(anyTransfer.rows[0]).toBeDefined();
      await expect(
        pgCheck.query(`UPDATE transfers SET status = 'FAILED' WHERE id = $1`, [anyTransfer.rows[0]!.id]),
      ).rejects.toThrow(/completed transfer can only transition to REVERSED/i);
    } finally {
      await pgCheck.end();
    }
  });

  it('posts DEMO_POS and DEMO_BILL payments idempotently with audit logs and daily limits', async () => {
    const runId = randomUUID();
    // Register a fresh user so the 500,000 SDG/day counter starts at 0.
    const posEmail = `pos-${runId}@example.test`;
    const reg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: posEmail, password: 'pos-integration-password-2026' }),
    });
    expect(reg.status).toBe(201);
    const posToken = ((await reg.json()) as { accessToken: string }).accessToken;
    const posReq = async (path: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      headers.set('authorization', `Bearer ${posToken}`);
      headers.set('content-type', 'application/json');
      const response = await fetch(`${baseUrl}/api${path}`, { ...init, headers });
      const body = (await response.json()) as Record<string, unknown>;
      return { response, body };
    };

    const posWallet = await posReq('/demo/wallets', { method: 'POST', body: JSON.stringify({ currency: 'SDG' }) });
    expect(posWallet.response.status).toBe(201);
    const posWalletId = posWallet.body.id as string;
    const posCredit = await posReq(`/demo/wallets/${posWalletId}/credit`, {
      method: 'POST',
      body: JSON.stringify({ amountMinor: '600000', reference: `pos-fund-${runId}` }),
    });
    expect(posCredit.response.status).toBe(201);

    const posKey = randomUUID();
    const posSale = await posReq('/demo/payments', {
      method: 'POST',
      headers: { 'idempotency-key': posKey },
      body: JSON.stringify({ walletId: posWalletId, kind: 'pos', method: 'qr', amountMinor: '250000' }),
    });
    expect(posSale.response.status).toBe(201);
    expect(posSale.body).toMatchObject({
      status: 'COMPLETED',
      amountMinor: '250000',
      remainingMinor: '350000',
      idempotentReplay: false,
    });
    expect(typeof posSale.body.createdAt).toBe('string');

    // Replay returns the original journal without debiting twice.
    const posReplay = await posReq('/demo/payments', {
      method: 'POST',
      headers: { 'idempotency-key': posKey },
      body: JSON.stringify({ walletId: posWalletId, kind: 'pos', method: 'qr', amountMinor: '250000' }),
    });
    expect(posReplay.response.status).toBe(201);
    expect(posReplay.body).toMatchObject({
      journalEntryId: posSale.body.journalEntryId,
      remainingMinor: '350000',
      idempotentReplay: true,
    });

    // Second payment (bill) consumes remaining 250,000 of the 500,000 SDG daily cap.
    const billKey = randomUUID();
    const billPay = await posReq('/demo/payments', {
      method: 'POST',
      headers: { 'idempotency-key': billKey },
      body: JSON.stringify({
        walletId: posWalletId,
        kind: 'electricity',
        provider: 'فاتورة كهرباء تجريبية',
        amountMinor: '250000',
      }),
    });
    expect(billPay.response.status).toBe(201);
    expect(billPay.body.remainingMinor).toBe('100000');

    // Third payment hits the daily 500,000 SDG cap.
    const overDaily = await posReq('/demo/payments', {
      method: 'POST',
      headers: { 'idempotency-key': randomUUID() },
      body: JSON.stringify({ walletId: posWalletId, kind: 'pos', method: 'nfc', amountMinor: '1' }),
    });
    expect(overDaily.response.status).toBe(422);

    // Journals expose both DEMO_POS and DEMO_BILL with caller-owned posting flags.
    const journals = await posReq('/ledger/journals');
    expect(journals.response.status).toBe(200);
    const list = journals.body as unknown as Array<{ type: string; id: string }>;
    expect(list.some((j) => j.type === 'DEMO_POS' && j.id === posSale.body.journalEntryId)).toBe(true);
    expect(list.some((j) => j.type === 'DEMO_BILL' && j.id === billPay.body.journalEntryId)).toBe(true);

    // Audit log records DEMO_POS_POSTED and DEMO_BILL_POSTED atomically.
    const pgAudit = new Client({ connectionString: integrationDatabaseUrl, connectionTimeoutMillis: 5000 });
    await pgAudit.connect();
    try {
      const audits = await pgAudit.query<{ action: string }>(
        `SELECT action FROM audit_logs WHERE entity_id IN ($1, $2) ORDER BY action`,
        [posSale.body.journalEntryId, billPay.body.journalEntryId],
      );
      expect(audits.rows.map((r) => r.action)).toEqual(['DEMO_BILL_POSTED', 'DEMO_POS_POSTED']);
    } finally {
      await pgAudit.end();
    }
  });

});
