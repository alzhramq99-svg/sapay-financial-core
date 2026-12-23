import { createHmac } from 'node:crypto';
import { AuthService } from '../src/auth/auth.service';

describe('AuthService access tokens', () => {
  const secret = 'unit-test-secret-that-is-long-enough-123456';
  let service: AuthService;
  beforeEach(() => {
    process.env.AUTH_TOKEN_SECRET = secret;
    service = new AuthService({} as any);
  });
  afterAll(() => { delete process.env.AUTH_TOKEN_SECRET; });

  function token(payload: Record<string, unknown>, header: Record<string, unknown> = { alg: 'HS256', typ: 'JWT' }) {
    const data = `${Buffer.from(JSON.stringify(header)).toString('base64url')}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}`;
    return `${data}.${createHmac('sha256', secret).update(data).digest('base64url')}`;
  }

  it('accepts a valid token with the expected issuer and audience', () => {
    const now = Math.floor(Date.now() / 1000);
    expect(service.verifyToken(token({ sub: 'user-1', iss: 'sapay-api', aud: 'sapay-client', iat: now, exp: now + 900 }))).toEqual({ userId: 'user-1' });
  });

  it.each([
    ['wrong issuer', { iss: 'other-api', aud: 'sapay-client' }],
    ['wrong audience', { iss: 'sapay-api', aud: 'other-client' }],
    ['missing issuer', { aud: 'sapay-client' }],
    ['missing audience', { iss: 'sapay-api' }],
  ])('rejects a token with %s', (_label, claims) => {
    const now = Math.floor(Date.now() / 1000);
    expect(() => service.verifyToken(token({ sub: 'user-1', ...claims, iat: now, exp: now + 900 }))).toThrow('Invalid or expired access token');
  });

  it('rejects tokens with an excessive lifetime or future issue time', () => {
    const now = Math.floor(Date.now() / 1000);
    expect(() => service.verifyToken(token({ sub: 'user-1', iss: 'sapay-api', aud: 'sapay-client', iat: now, exp: now + 901 }))).toThrow();
    expect(() => service.verifyToken(token({ sub: 'user-1', iss: 'sapay-api', aud: 'sapay-client', iat: now + 120, exp: now + 900 }))).toThrow();
  });

  it('rejects a non-JWT header even with a valid signature', () => {
    const now = Math.floor(Date.now() / 1000);
    expect(() => service.verifyToken(token({ sub: 'user-1', iss: 'sapay-api', aud: 'sapay-client', iat: now, exp: now + 900 }, { alg: 'HS256', typ: 'NOT-JWT' }))).toThrow();
  });
});

describe('AuthService registration and login messages', () => {
  beforeEach(() => { process.env.AUTH_TOKEN_SECRET = 'unit-test-secret-that-is-long-enough-123456'; });
  afterAll(() => { delete process.env.AUTH_TOKEN_SECRET; });

  it('reports an existing email with a stable code and does not touch the existing account', async () => {
    const statements: string[] = [];
    const query = jest.fn(async (sql: string) => {
      statements.push(sql);
      throw Object.assign(new Error('duplicate key value violates unique constraint'), { code: '23505' });
    });
    const db = {
      query,
      withTransaction: jest.fn(async (work: (client: any) => Promise<unknown>) => work({ query })),
    };
    const service = new AuthService(db as any);
    await expect(service.register({ email: ' Saad@Example.com ', password: 'a-long-password-1' })).rejects.toMatchObject({
      status: 409,
      response: { code: 'EMAIL_ALREADY_REGISTERED', message: expect.stringContaining('Forgot password?') },
    });
    expect(statements).toHaveLength(1);
    expect(statements[0]).toMatch(/^INSERT INTO app_users/);
    expect(statements.join(' ')).not.toMatch(/UPDATE|DELETE/i);
  });

  it('validates email and password with stable codes', async () => {
    const service = new AuthService({ query: jest.fn() } as any);
    await expect(service.register({ email: 'bad', password: 'a-long-password-1' })).rejects.toMatchObject({ response: { code: 'INVALID_EMAIL' } });
    await expect(service.register({ email: 'ok@example.com', password: 'short' })).rejects.toMatchObject({ response: { code: 'WEAK_PASSWORD' } });
  });

  it('uses one generic message for unknown email and wrong password', async () => {
    const service = new AuthService({ query: jest.fn(async () => ({ rows: [] })) } as any);
    const verifySpy = jest.spyOn(service as any, 'verifyPassword');
    await expect(service.login({ email: 'nobody@example.com', password: 'whatever-123' })).rejects.toMatchObject({
      status: 401, response: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' },
    });
    expect(verifySpy).toHaveBeenCalledTimes(1);
  });

  it('fails fast in onModuleInit when AUTH_TOKEN_SECRET is too short or missing with DB/prod', () => {
    const prevEnv = process.env.NODE_ENV;
    const prevDb = process.env.DATABASE_URL;
    const prevPgHost = process.env.PGHOST;
    const prevSecret = process.env.AUTH_TOKEN_SECRET;
    try {
      const service = new AuthService({ query: jest.fn() } as any);
      process.env.AUTH_TOKEN_SECRET = 'short';
      expect(() => service.onModuleInit()).toThrow('AUTH_TOKEN_SECRET must be set to at least 32 characters.');

      delete process.env.AUTH_TOKEN_SECRET;
      process.env.NODE_ENV = 'production';
      expect(() => service.onModuleInit()).toThrow('AUTH_TOKEN_SECRET must be set to at least 32 characters.');

      process.env.NODE_ENV = 'test';
      process.env.DATABASE_URL = 'postgresql://user:pass@127.0.0.1:5432/db';
      expect(() => service.onModuleInit()).toThrow('AUTH_TOKEN_SECRET must be set to at least 32 characters.');

      delete process.env.DATABASE_URL;
      delete process.env.PGHOST;
      expect(() => service.onModuleInit()).not.toThrow();
    } finally {
      if (prevEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = prevEnv;
      if (prevDb === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = prevDb;
      if (prevPgHost === undefined) delete process.env.PGHOST; else process.env.PGHOST = prevPgHost;
      if (prevSecret === undefined) delete process.env.AUTH_TOKEN_SECRET; else process.env.AUTH_TOKEN_SECRET = prevSecret;
    }
  });
});

describe('AuthService sessions, refresh rotation, and revocation', () => {
  beforeEach(() => { process.env.AUTH_TOKEN_SECRET = 'unit-test-secret-that-is-long-enough-123456'; });
  afterAll(() => { delete process.env.AUTH_TOKEN_SECRET; });

  it('rejects access tokens without a session id or with a revoked session', async () => {
    const query = jest.fn<Promise<any>, [string, unknown[]?]>(async () => ({ rowCount: 0, rows: [] }));
    const service = new AuthService({ query } as any);

    await expect(service.verifyActiveSession('u1', undefined)).rejects.toMatchObject({
      status: 401, response: { code: 'SESSION_REQUIRED' },
    });
    expect(query).not.toHaveBeenCalled();

    await expect(service.verifyActiveSession('u1', 'revoked-sid')).rejects.toMatchObject({
      status: 401, response: { code: 'SESSION_REVOKED' },
    });
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('rejects malformed refresh tokens without touching the database', async () => {
    const withTransaction = jest.fn();
    const service = new AuthService({ withTransaction } as any);
    await expect(service.refresh({ refreshToken: 'short-token' })).rejects.toMatchObject({
      status: 401, response: { code: 'INVALID_REFRESH_TOKEN' },
    });
    expect(withTransaction).not.toHaveBeenCalled();
  });

  it('commits family revocation and audit log before throwing 401 on rotated token reuse', async () => {
    const validToken = 'A'.repeat(43);
    let committed = false;
    const query = jest.fn<Promise<any>, [string, unknown[]?]>(async (sql) => {
      if (sql.includes('SELECT family_id FROM user_sessions')) {
        return { rowCount: 1, rows: [{ family_id: 'fam-1' }] };
      }
      if (sql.includes('FROM user_sessions s')) {
        return {
          rowCount: 1,
          rows: [{
            id: 'old-sid',
            family_id: 'fam-1',
            user_id: 'u1',
            email: 'saad@example.com',
            user_status: 'ACTIVE',
            expires_at: new Date(Date.now() + 60_000),
            revoked_at: new Date(),
            revoked_reason: 'ROTATED',
          }],
        };
      }
      return { rowCount: 1, rows: [] };
    });
    const service = new AuthService({
      withTransaction: async (work: (client: any) => Promise<unknown>) => {
        const res = await work({ query });
        committed = true;
        return res;
      },
    } as any);

    await expect(service.refresh({ refreshToken: validToken })).rejects.toMatchObject({
      status: 401, response: { code: 'SESSION_REVOKED' },
    });
    expect(committed).toBe(true);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('pg_advisory_xact_lock'), ['session-family:fam-1']);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("revoked_reason = 'REUSE_DETECTED'"), ['fam-1']);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("'SESSION_REUSE_DETECTED'"), ['u1', 'fam-1', expect.any(String)]);
  });

  it('rotates a valid refresh token and issues a new access token carrying the new sid', async () => {
    const validToken = 'B'.repeat(43);
    const familyCreatedAt = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    const query = jest.fn<Promise<any>, [string, unknown[]?]>(async (sql) => {
      if (sql.includes('SELECT family_id FROM user_sessions')) {
        return { rowCount: 1, rows: [{ family_id: 'fam-1' }] };
      }
      if (sql.includes('FROM user_sessions s')) {
        return {
          rowCount: 1,
          rows: [{
            id: 'old-sid',
            family_id: 'fam-1',
            family_created_at: familyCreatedAt,
            user_id: 'u1',
            email: 'saad@example.com',
            user_status: 'ACTIVE',
            expires_at: new Date(Date.now() + 60_000),
            revoked_at: null,
            revoked_reason: null,
          }],
        };
      }
      if (sql.includes('INSERT INTO user_sessions')) return { rowCount: 1, rows: [{ id: 'new-sid' }] };
      return { rowCount: 1, rows: [] };
    });
    const service = new AuthService({
      withTransaction: async (work: (client: any) => Promise<unknown>) => work({ query }),
    } as any);

    const result = await service.refresh({ refreshToken: validToken });
    expect(result.refreshToken).not.toBe(validToken);
    expect(service.verifyToken(result.accessToken)).toEqual({ userId: 'u1', sessionId: 'new-sid' });
    expect(query).toHaveBeenCalledWith(expect.stringContaining('pg_advisory_xact_lock'), ['session-family:fam-1']);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('LEAST(now()'), expect.arrayContaining(['fam-1', familyCreatedAt.toISOString(), 'u1']));
    expect(query).toHaveBeenCalledWith(expect.stringContaining("revoked_reason = 'ROTATED'"), ['old-sid', 'new-sid']);
  });

  it('rejects and revokes a session family past its 90-day absolute lifetime', async () => {
    const validToken = 'C'.repeat(43);
    const query = jest.fn<Promise<any>, [string, unknown[]?]>(async (sql) => {
      if (sql.includes('SELECT family_id FROM user_sessions')) {
        return { rowCount: 1, rows: [{ family_id: 'fam-expired' }] };
      }
      if (sql.includes('FROM user_sessions s')) {
        return {
          rowCount: 1,
          rows: [{
            id: 'old-sid',
            family_id: 'fam-expired',
            family_created_at: new Date(Date.now() - 91 * 24 * 60 * 60 * 1000),
            user_id: 'u1',
            email: 'saad@example.com',
            user_status: 'ACTIVE',
            expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000),
            revoked_at: null,
            revoked_reason: null,
          }],
        };
      }
      return { rowCount: 1, rows: [] };
    });
    const service = new AuthService({
      withTransaction: async (work: (client: any) => Promise<unknown>) => work({ query }),
    } as any);

    await expect(service.refresh({ refreshToken: validToken })).rejects.toMatchObject({
      status: 401, response: { code: 'INVALID_REFRESH_TOKEN' },
    });
    expect(query).toHaveBeenCalledWith(expect.stringContaining("revoked_reason = 'MAX_LIFETIME_EXCEEDED'"), ['fam-expired']);
  });

  it('revokes session family on logout using only a refresh token', async () => {
    const validToken = 'D'.repeat(43);
    const query = jest.fn<Promise<any>, [string, unknown[]?]>(async (sql) => {
      if (sql.includes('SELECT family_id, user_id FROM user_sessions WHERE refresh_token_hash')) {
        return { rowCount: 1, rows: [{ family_id: 'fam-logout', user_id: 'u1' }] };
      }
      if (sql.includes('UPDATE user_sessions')) {
        return { rowCount: 1, rows: [{ family_id: 'fam-logout' }] };
      }
      return { rowCount: 1, rows: [] };
    });
    const service = new AuthService({
      withTransaction: async (work: (client: any) => Promise<unknown>) => work({ query }),
    } as any);

    await expect(service.logout({ refreshToken: validToken })).resolves.toEqual({ loggedOut: true });
    const lockIndex = query.mock.calls.findIndex(([sql]) => sql.includes('pg_advisory_xact_lock'));
    const updateIndex = query.mock.calls.findIndex(([sql]) => sql.includes("revoked_reason = 'LOGOUT'"));
    expect(lockIndex).toBeGreaterThanOrEqual(0);
    expect(lockIndex).toBeLessThan(updateIndex);
    expect(query.mock.calls[lockIndex]?.[1]).toEqual(['session-family:fam-logout']);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("revoked_reason = 'LOGOUT'"), ['u1', 'fam-logout']);
  });
});
