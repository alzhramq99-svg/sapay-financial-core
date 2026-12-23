import { createCorsOriginChecker, isLocalOrigin, parseAllowedOrigins } from '../src/security/cors';

describe('CORS origin configuration', () => {
  function check(checker: ReturnType<typeof createCorsOriginChecker>, origin?: string): boolean {
    let allowed = false;
    checker(origin, (err, value) => {
      if (err) throw err;
      allowed = Boolean(value);
    });
    return allowed;
  }

  it('allows requests with no Origin header, Capacitor origins, and default deployment origins', () => {
    const checker = createCorsOriginChecker({ nodeEnv: 'production' });
    expect(check(checker, undefined)).toBe(true);
    expect(check(checker, 'https://sapay-api.onrender.com')).toBe(true);
    expect(check(checker, 'https://localhost')).toBe(true);
    expect(check(checker, 'http://localhost')).toBe(true);
    expect(check(checker, 'capacitor://localhost')).toBe(true);
    expect(check(checker, 'https://sapay-financial-core-abc123-saad-ali5.vercel.app')).toBe(true);
  });

  it('blocks arbitrary localhost ports in production unless explicitly enabled', () => {
    const prod = createCorsOriginChecker({ nodeEnv: 'production' });
    expect(check(prod, 'http://localhost:4173')).toBe(false);
    expect(check(prod, 'http://127.0.0.1:8080')).toBe(false);

    const prodWithOverride = createCorsOriginChecker({ nodeEnv: 'production', allowLocalhostEnv: 'true' });
    expect(check(prodWithOverride, 'http://localhost:4173')).toBe(true);

    const dev = createCorsOriginChecker({ nodeEnv: 'development' });
    expect(check(dev, 'http://localhost:4173')).toBe(true);
    expect(check(dev, 'http://[::1]:3000')).toBe(true);
  });

  it('accepts valid extra origins from CORS_ALLOWED_ORIGINS and rejects unknown origins', () => {
    const checker = createCorsOriginChecker({
      nodeEnv: 'production',
      extraOriginsEnv: 'https://preview.example.com, https://beta.example.com/, capacitor://localhost',
    });
    expect(check(checker, 'https://preview.example.com')).toBe(true);
    expect(check(checker, 'https://beta.example.com')).toBe(true);
    expect(check(checker, 'capacitor://localhost')).toBe(true);
    expect(check(checker, 'https://evil.example.com')).toBe(false);
    expect(() => parseAllowedOrigins('capacitor://localhost/path')).toThrow(/bare origins/);
  });

  it('rejects malformed or path-bearing origins in CORS_ALLOWED_ORIGINS', () => {
    expect(() => parseAllowedOrigins('not-a-url')).toThrow(/Invalid origin/);
    expect(() => parseAllowedOrigins('https://example.com/path')).toThrow(/bare origins/);
    expect(() => parseAllowedOrigins('https://user:pass@example.com')).toThrow(/bare origins/);
    expect(isLocalOrigin('http://localhost:5173')).toBe(true);
    expect(isLocalOrigin('https://example.com')).toBe(false);
  });
});
