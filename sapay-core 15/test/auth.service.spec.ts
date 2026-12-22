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
    const db = {
      query: jest.fn(async (sql: string) => {
        statements.push(sql);
        throw Object.assign(new Error('duplicate key value violates unique constraint'), { code: '23505' });
      }),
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
      expect(() => service.onModuleInit()).not.toThrow();
    } finally {
      if (prevEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = prevEnv;
      if (prevDb === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = prevDb;
      if (prevSecret === undefined) delete process.env.AUTH_TOKEN_SECRET; else process.env.AUTH_TOKEN_SECRET = prevSecret;
    }
  });
});
