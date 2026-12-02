import {
  AUTH_PER_ACCOUNT_LIMIT,
  AUTH_PER_IP_LIMIT,
  RATE_LIMIT_MAX_ACCOUNT_BUCKETS,
  RateLimitMiddleware,
  resetRateLimitBucketsForTests,
} from '../src/security/rate-limit.middleware';

describe('RateLimitMiddleware', () => {
  const middleware = new RateLimitMiddleware();
  // Behind Render without TRUST_PROXY_HOPS every client shares the proxy address.
  const PROXY_IP = '10.0.0.1';

  beforeEach(() => resetRateLimitBucketsForTests());

  function call(path: string, options: { ip?: string; email?: string; method?: string } = {}) {
    const ip = options.ip ?? PROXY_IP;
    const req = {
      method: options.method ?? 'POST',
      originalUrl: path,
      ip,
      socket: { remoteAddress: ip },
      body: options.email === undefined ? undefined : { email: options.email, password: 'x' },
    } as any;
    const headers: Record<string, string> = {};
    const res = {
      setHeader: (key: string, value: string) => { headers[key] = value; },
      statusCode: 200,
      status(code: number) { this.statusCode = code; return this; },
      json: jest.fn(),
    } as any;
    const next = jest.fn();
    middleware.use(req, res, next);
    return { res, next, headers, body: res.json.mock.calls[0]?.[0] };
  }

  it('limits one account to 5 login attempts per minute and explains the wait', () => {
    for (let i = 0; i < AUTH_PER_ACCOUNT_LIMIT; i++) {
      expect(call('/api/auth/login', { email: 'saad@example.com' }).next).toHaveBeenCalledTimes(1);
    }
    const blocked = call('/api/auth/login', { email: 'SAAD@example.com ' });
    expect(blocked.res.statusCode).toBe(429);
    expect(blocked.next).not.toHaveBeenCalled();
    expect(blocked.body.code).toBe('RATE_LIMITED');
    expect(blocked.body.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(blocked.body.retryAfterSeconds).toBeLessThanOrEqual(60);
    expect(blocked.headers['Retry-After']).toBe(String(blocked.body.retryAfterSeconds));
    expect(blocked.body.message).toContain(`${blocked.body.retryAfterSeconds} seconds`);
  });

  it('normalizes case and trailing slashes to the same auth bucket', () => {
    for (let i = 0; i < AUTH_PER_ACCOUNT_LIMIT; i++) {
      expect(call('/api/auth/login', { email: 'same@example.com' }).next).toHaveBeenCalledTimes(1);
    }
    expect(call('/api/auth/LOGIN/', { email: 'same@example.com' }).res.statusCode).toBe(429);
  });

  it('does not allocate account buckets for requests rejected by the IP limit', () => {
    const ip = '203.0.113.20';
    for (let i = 0; i < AUTH_PER_IP_LIMIT; i++) {
      expect(call('/api/auth/login', { ip, email: `allowed${i}@example.com` }).next).toHaveBeenCalledTimes(1);
    }
    for (let i = 0; i < 10_050; i++) {
      expect(call('/api/auth/login', { ip, email: `blocked${i}@example.com` }).res.statusCode).toBe(429);
    }
    expect(call('/api/auth/login', { ip: '203.0.113.21', email: 'fresh@example.com' }).next).toHaveBeenCalledTimes(1);
  });

  it('does not block other users who share the same proxy IP', () => {
    for (let i = 0; i < AUTH_PER_ACCOUNT_LIMIT + 1; i++) call('/api/auth/login', { email: 'one@example.com' });
    expect(call('/api/auth/login', { email: 'two@example.com' }).next).toHaveBeenCalledTimes(1);
  });

  it('never blocks registration because of failed logins', () => {
    for (let i = 0; i < AUTH_PER_ACCOUNT_LIMIT + 3; i++) call('/api/auth/login', { email: 'new@example.com' });
    expect(call('/api/auth/login', { email: 'new@example.com' }).res.statusCode).toBe(429);
    expect(call('/api/auth/register', { email: 'new@example.com' }).next).toHaveBeenCalledTimes(1);
    expect(call('/api/auth/password-reset/request', { email: 'new@example.com' }).next).toHaveBeenCalledTimes(1);
  });

  it('still caps attempts per client IP across many accounts', () => {
    const ip = '203.0.113.9';
    for (let i = 0; i < AUTH_PER_IP_LIMIT; i++) {
      expect(call('/api/auth/login', { ip, email: `user${i}@example.com` }).next).toHaveBeenCalledTimes(1);
    }
    expect(call('/api/auth/login', { ip, email: 'another@example.com' }).res.statusCode).toBe(429);
    expect(call('/api/auth/login', { ip: '203.0.113.10', email: 'another@example.com' }).next).toHaveBeenCalledTimes(1);
  });

  it('limits requests without an email per IP only', () => {
    for (let i = 0; i < AUTH_PER_IP_LIMIT; i++) call('/api/auth/password-reset/confirm', { ip: '198.51.100.7' });
    expect(call('/api/auth/password-reset/confirm', { ip: '198.51.100.7' }).res.statusCode).toBe(429);
  });

  it('does not count CORS preflight requests', () => {
    for (let i = 0; i < 50; i++) call('/api/auth/login', { method: 'OPTIONS' });
    expect(call('/api/auth/login', { email: 'preflight@example.com' }).next).toHaveBeenCalledTimes(1);
  });

  it('keeps accepting new clients when the bounded account bucket cache is full', () => {
    for (let i = 0; i < RATE_LIMIT_MAX_ACCOUNT_BUCKETS; i++) {
      const ip = `198.51.${Math.floor(i / 250)}.${i % 250}`;
      expect(call('/api/auth/login', { ip, email: `user${i}@example.com` }).next).toHaveBeenCalledTimes(1);
    }

    // At the account-bucket cap, a fresh user still gets an IP bucket and is not
    // rejected just because the process-wide cache is full.
    const ip = '203.0.113.250';
    expect(call('/api/auth/login', { ip, email: 'new-user@example.com' }).next).toHaveBeenCalledTimes(1);
    for (let i = 1; i < AUTH_PER_IP_LIMIT; i++) {
      expect(call('/api/auth/login', { ip, email: `new-user-${i}@example.com` }).next).toHaveBeenCalledTimes(1);
    }
    const blocked = call('/api/auth/login', { ip, email: 'another-new-user@example.com' });
    expect(blocked.res.statusCode).toBe(429);
    expect(blocked.body.code).toBe('RATE_LIMITED');
  });

  it('shares the general API bucket across endpoints for the same IP', () => {
    const ip = '203.0.113.50';
    for (let i = 0; i < 120; i++) {
      expect(call(`/api/wallets?page=${i}`, { ip, method: 'GET' }).next).toHaveBeenCalledTimes(1);
    }
    expect(call('/api/transfers', { ip }).res.statusCode).toBe(429);
  });
});
