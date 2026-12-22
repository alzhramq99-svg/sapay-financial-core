import { BadRequestException, ConflictException, Injectable, OnModuleInit, UnauthorizedException } from '@nestjs/common';
import { createHmac, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { DatabaseService } from '../database/database.service';
const scrypt = promisify(scryptCallback);
const TTL = 900;
const TOKEN_ISSUER = 'sapay-api';
const TOKEN_AUDIENCE = 'sapay-client';
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Error bodies carry a stable `code` so clients can show localized (AR/EN) messages. */
export function authError(code: string, message: string) {
  return { code, message };
}
export function normalizeEmail(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}
export function assertValidEmail(email: string): void {
  if (!EMAIL_PATTERN.test(email) || email.length > 254) {
    throw new BadRequestException({ statusCode: 400, ...authError('INVALID_EMAIL', 'A valid email is required') });
  }
}
export function assertValidPassword(password: unknown): asserts password is string {
  if (typeof password !== 'string' || password.length < 12 || password.length > 128) {
    throw new BadRequestException({ statusCode: 400, ...authError('WEAK_PASSWORD', 'Password must be 12–128 characters') });
  }
}
@Injectable()
export class AuthService implements OnModuleInit {
  private dummyPasswordHash?: Promise<string>;
  constructor(private readonly db: DatabaseService) {}
  onModuleInit(): void {
    const raw = process.env.AUTH_TOKEN_SECRET;
    const requiresSecret =
      process.env.NODE_ENV === 'production' ||
      Boolean(process.env.DATABASE_URL?.trim() || process.env.PGHOST?.trim());
    if (requiresSecret || (raw !== undefined && raw !== '')) {
      this.secret();
    }
  }
  private secret(): string {
    const value = process.env.AUTH_TOKEN_SECRET;
    if (!value || value.length < 32) throw new Error('AUTH_TOKEN_SECRET must be set to at least 32 characters.');
    return value;
  }
  private getDummyPasswordHash(): Promise<string> {
    if (!this.dummyPasswordHash) {
      this.dummyPasswordHash = this.hashPassword(randomBytes(32).toString('base64url'));
    }
    return this.dummyPasswordHash;
  }
  async hashPassword(password: string): Promise<string> {
    const salt = randomBytes(16);
    const hash = await scrypt(password, salt, 64) as Buffer;
    return `scrypt:${salt.toString('hex')}:${hash.toString('hex')}`;
  }
  private async verifyPassword(password: string, stored: string): Promise<boolean> {
    const [scheme, saltHex, hashHex] = stored.split(':');
    if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
    const expected = Buffer.from(hashHex, 'hex');
    const actual = await scrypt(password, Buffer.from(saltHex, 'hex'), expected.length) as Buffer;
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  }
  private issueToken(userId: string): string {
    const now = Math.floor(Date.now() / 1000);
    const h = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const p = Buffer.from(JSON.stringify({ sub: userId, iss: TOKEN_ISSUER, aud: TOKEN_AUDIENCE, iat: now, exp: now + TTL })).toString('base64url');
    const data = `${h}.${p}`;
    return `${data}.${createHmac('sha256', this.secret()).update(data).digest('base64url')}`;
  }
  verifyToken(token: string): { userId: string } {
    try {
      const parts = token.split('.');
      if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) throw new Error();
      const data = `${parts[0]}.${parts[1]}`;
      const expected = createHmac('sha256', this.secret()).update(data).digest();
      const actual = Buffer.from(parts[2]!, 'base64url');
      if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new Error();
      const header = JSON.parse(Buffer.from(parts[0]!, 'base64url').toString());
      const payload = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString());
      if (header.alg !== 'HS256' || header.typ !== 'JWT' ||
          typeof payload.sub !== 'string' || payload.sub.length === 0 ||
          payload.iss !== TOKEN_ISSUER || payload.aud !== TOKEN_AUDIENCE ||
          !Number.isInteger(payload.iat) || payload.iat > Math.floor(Date.now() / 1000) + 60 ||
          !Number.isInteger(payload.exp) || payload.exp <= Math.floor(Date.now() / 1000) ||
          payload.exp <= payload.iat || payload.exp - payload.iat > TTL) throw new Error();
      return { userId: payload.sub };
    } catch { throw new UnauthorizedException('Invalid or expired access token'); }
  }
  async register(input: { email: string; password: string }) {
    const email = normalizeEmail(input?.email);
    const password = input?.password;
    assertValidEmail(email);
    assertValidPassword(password);
    const passwordHash = await this.hashPassword(password);
    try {
      const result = await this.db.query(`INSERT INTO app_users (external_ref,email,password_hash) VALUES ($1,$1,$2) RETURNING id,email`,[email,passwordHash]);
      const user = result.rows[0];
      if (!user) throw new Error('User registration did not return a record');
      return { user:{id:user.id,email:user.email}, accessToken:this.issueToken(user.id), tokenType:'Bearer', expiresIn:TTL };
    } catch (error: any) {
      // The existing account is left untouched (no update, no deletion of its wallets).
      if (error?.code === '23505') {
        throw new ConflictException({ statusCode: 409, ...authError('EMAIL_ALREADY_REGISTERED',
          'An account with this email already exists. Sign in instead, or use "Forgot password?" to set a new password.') });
      }
      throw error;
    }
  }
  async login(input: { email: string; password: string }) {
    const email = normalizeEmail(input?.email);
    const password = typeof input?.password === 'string' ? input.password : '';
    const result = await this.db.query(`SELECT id,email,password_hash FROM app_users WHERE email=$1 AND status='ACTIVE'`,[email]);
    const user = result.rows[0];
    // Run scrypt even when the account does not exist so timing does not leak email registration.
    const storedHash = user?.password_hash ? String(user.password_hash) : await this.getDummyPasswordHash();
    const valid = await this.verifyPassword(password, storedHash);
    if (!valid || !user?.password_hash) {
      throw new UnauthorizedException({ statusCode: 401, ...authError('INVALID_CREDENTIALS', 'Invalid email or password') });
    }
    return { user:{id:user.id,email:user.email}, accessToken:this.issueToken(user.id), tokenType:'Bearer', expiresIn:TTL };
  }
}
