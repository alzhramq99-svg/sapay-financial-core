import { parseTrustProxyHops } from '../src/security/trust-proxy';

describe('parseTrustProxyHops', () => {
  it('is off by default', () => {
    expect(parseTrustProxyHops(undefined)).toBe(0);
    expect(parseTrustProxyHops(' ')).toBe(0);
  });
  it('accepts a small explicit hop count', () => {
    expect(parseTrustProxyHops('1')).toBe(1);
    expect(parseTrustProxyHops('2')).toBe(2);
  });
  it.each(['true', '-1', '1.5', '6', 'abc'])('rejects %s', (value) => {
    expect(() => parseTrustProxyHops(value)).toThrow('TRUST_PROXY_HOPS');
  });
});
