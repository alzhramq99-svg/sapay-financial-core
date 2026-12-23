import { BadRequestException, ConflictException, Injectable, OnModuleInit, UnauthorizedException } from '@nestjs/common';
import { createHash, createHmac, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { DatabaseService } from '../database/database.service';
const scrypt = promisify(scryptCallback);
const TTL = 900;
export const REFRESH_TTL_SECONDS = 30 * 24 * 60 * 60;
export const SESSION_MAX_LIFETIME_SECONDS = 90 * 24 * 60 * 60;
const REFRESH_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const TOKEN_ISSUER = 'sapay-api';
const TOKEN_AUDIENCE = 'sapay-client';
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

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
  private issueToken(userId: string, sessionId?: string): string {
    const now = Math.floor(Date.now() / 1000);
    const h = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const payload: Record<string, unknown> = { sub: userId, iss: TOKEN_ISSUER, aud: TOKEN_AUDIENCE, iat: now, exp: now + TTL };
    if (sessionId) payload.sid = sessionId;
    const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const data = `${h}.${p}`;
    return `${data}.${createHmac('sha256', this.secret()).update(data).digest('base64url')}`;
  }
  verifyToken(token: string): { userId: string; sessionId?: string } {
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
          (payload.sid !== undefined && (typeof payload.sid !== 'string' || payload.sid.length === 0)) ||
          payload.iss !== TOKEN_ISSUER || payload.aud !== TOKEN_AUDIENCE ||
          !Number.isInteger(payload.iat) || payload.iat > Math.floor(Date.now() / 1000) + 60 ||
          !Number.isInteger(payload.exp) || payload.exp <= Math.floor(Date.now() / 1000) ||
          payload.exp <= payload.iat || payload.exp - payload.iat > TTL) throw new Error();
      return payload.sid ? { userId: payload.sub, sessionId: payload.sid } : { userId: payload.sub };
    } catch { throw new UnauthorizedException('Invalid or expired access token'); }
  }
  async verifyActiveSession(userId: string, sessionId?: string): Promise<void> {
    if (!sessionId) {
      throw new UnauthorizedException({ statusCode: 401, ...authError('SESSION_REQUIRED', 'Session expired. Sign in again.') });
    }
    const result = await this.db.query<{ id: string }>(
      `SELECT s.id
         FROM user_sessions s
         JOIN app_users u ON u.id = s.user_id
        WHERE s.id = $1 AND s.user_id = $2
          AND s.revoked_at IS NULL AND s.expires_at > now()
          AND u.status = 'ACTIVE'`,
      [sessionId, userId],
    );
    if (!result.rowCount) {
      throw new UnauthorizedException({ statusCode: 401, ...authError('SESSION_REVOKED', 'Session expired or revoked. Sign in again.') });
    }
  }
  private async createSession(userId: string, client?: { query: DatabaseService['query'] }): Promise<{ sessionId: string; accessToken: string; refreshToken: string }> {
    const refreshToken = randomBytes(32).toString('base64url');
    const tokenHash = hashRefreshToken(refreshToken);
    const runner = client ?? this.db;
    const result = await runner.query<{ id: string }>(
      `INSERT INTO user_sessions (user_id, refresh_token_hash, expires_at)
       VALUES ($1, $2, now() + make_interval(secs => $3))
       RETURNING id`,
      [userId, tokenHash, REFRESH_TTL_SECONDS],
    );
    const sessionId = result.rows[0]?.id;
    if (!sessionId) throw new Error('Session creation did not return an id');
    return { sessionId, accessToken: this.issueToken(userId, sessionId), refreshToken };
  }
  async register(input: { email: string; password: string }) {
    const email = normalizeEmail(input?.email);
    const password = input?.password;
    assertValidEmail(email);
    assertValidPassword(password);
    const passwordHash = await this.hashPassword(password);
    try {
      return await this.db.withTransaction(async (client) => {
        const result = await client.query(`INSERT INTO app_users (external_ref,email,password_hash) VALUES ($1,$1,$2) RETURNING id,email`,[email,passwordHash]);
        const user = result.rows[0];
        if (!user) throw new Error('User registration did not return a record');
        const session = await this.createSession(user.id, client);
        return {
          user: { id: user.id, email: user.email },
          accessToken: session.accessToken,
          refreshToken: session.refreshToken,
          tokenType: 'Bearer',
          expiresIn: TTL,
          refreshExpiresIn: REFRESH_TTL_SECONDS,
        };
      });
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
    const session = await this.createSession(user.id);
    return {
      user: { id: user.id, email: user.email },
      accessToken: session.accessToken,
      refreshToken: session.refreshToken,
      tokenType: 'Bearer',
      expiresIn: TTL,
      refreshExpiresIn: REFRESH_TTL_SECONDS,
    };
  }
  async refresh(input: { refreshToken?: unknown }) {
    const token = typeof input?.refreshToken === 'string' ? input.refreshToken.trim() : '';
    if (!REFRESH_TOKEN_PATTERN.test(token)) {
      throw new UnauthorizedException({ statusCode: 401, ...authError('INVALID_REFRESH_TOKEN', 'Invalid or expired refresh token') });
    }
    const tokenHash = hashRefreshToken(token);
    const outcome = await this.db.withTransaction(async (client) => {
      const lookup = await client.query<{ family_id: string }>(
        `SELECT family_id FROM user_sessions WHERE refresh_token_hash = $1 LIMIT 1`,
        [tokenHash],
      );
      const familyId = lookup.rows[0]?.family_id;
      if (!familyId) return { status: 'invalid' as const };
      // Serialize rotation and family revocation (logout / reuse / reset) on one lock.
      await client.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
        [`session-family:${familyId}`],
      );
      const found = await client.query<{
        id: string;
        family_id: string;
        family_created_at: Date;
        user_id: string;
        email: string;
        user_status: string;
        expires_at: Date;
        revoked_at: Date | null;
        revoked_reason: string | null;
      }>(
        `SELECT s.id, s.family_id, s.family_created_at, s.user_id, u.email, u.status AS user_status,
                s.expires_at, s.revoked_at, s.revoked_reason
           FROM user_sessions s
           JOIN app_users u ON u.id = s.user_id
          WHERE s.refresh_token_hash = $1
          FOR UPDATE OF s`,
        [tokenHash],
      );
      const session = found.rows[0];
      if (!session) return { status: 'invalid' as const };
      if (session.revoked_at) {
        if (session.revoked_reason === 'ROTATED') {
          // Commit family revocation before throwing 401 so a stolen rotated token cannot persist.
          await client.query(
            `UPDATE user_sessions
                SET revoked_at = now(), revoked_reason = 'REUSE_DETECTED'
              WHERE family_id = $1 AND revoked_at IS NULL`,
            [session.family_id],
          );
          await client.query(
            `INSERT INTO audit_logs (actor_ref, action, entity_type, entity_id, details)
             VALUES ($1, 'SESSION_REUSE_DETECTED', 'user_session_family', $2, $3::jsonb)`,
            [session.user_id, session.family_id, JSON.stringify({ replayedSessionId: session.id })],
          );
          return { status: 'reused' as const };
        }
        return { status: 'revoked' as const };
      }
      const nowMs = Date.now();
      const familyCreatedAt = session.family_created_at ? new Date(session.family_created_at) : new Date(nowMs);
      const absoluteDeadlineMs = familyCreatedAt.getTime() + SESSION_MAX_LIFETIME_SECONDS * 1000;
      if (absoluteDeadlineMs <= nowMs) {
        await client.query(
          `UPDATE user_sessions SET revoked_at = now(), revoked_reason = 'MAX_LIFETIME_EXCEEDED' WHERE family_id = $1 AND revoked_at IS NULL`,
          [session.family_id],
        );
        return { status: 'invalid' as const };
      }
      if (new Date(session.expires_at).getTime() <= nowMs || session.user_status !== 'ACTIVE') {
        await client.query(
          `UPDATE user_sessions SET revoked_at = now(), revoked_reason = 'EXPIRED_OR_INACTIVE' WHERE id = $1 AND revoked_at IS NULL`,
          [session.id],
        );
        return { status: 'invalid' as const };
      }

      const nextRefreshToken = randomBytes(32).toString('base64url');
      const nextHash = hashRefreshToken(nextRefreshToken);
      const remainingSeconds = Math.max(1, Math.min(REFRESH_TTL_SECONDS, Math.floor((absoluteDeadlineMs - nowMs) / 1000)));
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO user_sessions (family_id, family_created_at, user_id, refresh_token_hash, expires_at)
         VALUES ($1, $2, $3, $4, LEAST(now() + make_interval(secs => $5), $6::timestamptz))
         RETURNING id`,
        [session.family_id, familyCreatedAt.toISOString(), session.user_id, nextHash, REFRESH_TTL_SECONDS, new Date(absoluteDeadlineMs).toISOString()],
      );
      const nextSessionId = inserted.rows[0]?.id;
      if (!nextSessionId) throw new Error('Session rotation did not return an id');
      await client.query(
        `UPDATE user_sessions
            SET revoked_at = now(), revoked_reason = 'ROTATED', replaced_by_id = $2
          WHERE id = $1`,
        [session.id, nextSessionId],
      );
      return {
        status: 'rotated' as const,
        user: { id: session.user_id, email: session.email },
        sessionId: nextSessionId,
        refreshToken: nextRefreshToken,
        refreshExpiresIn: remainingSeconds,
      };
    });

    if (outcome.status === 'reused' || outcome.status === 'revoked') {
      throw new UnauthorizedException({ statusCode: 401, ...authError('SESSION_REVOKED', 'Session expired or revoked. Sign in again.') });
    }
    if (outcome.status !== 'rotated') {
      throw new UnauthorizedException({ statusCode: 401, ...authError('INVALID_REFRESH_TOKEN', 'Invalid or expired refresh token') });
    }
    return {
      user: outcome.user,
      accessToken: this.issueToken(outcome.user.id, outcome.sessionId),
      refreshToken: outcome.refreshToken,
      tokenType: 'Bearer',
      expiresIn: TTL,
      refreshExpiresIn: outcome.refreshExpiresIn,
    };
  }
  async logout(input: { userId?: string; sessionId?: string; refreshToken?: unknown }): Promise<{ loggedOut: true }> {
    const refreshToken = typeof input.refreshToken === 'string' ? input.refreshToken.trim() : '';
    const hasRefresh = REFRESH_TOKEN_PATTERN.test(refreshToken);
    const hasSession = Boolean(input.userId && input.sessionId);
    if (!hasSession && !hasRefresh) return { loggedOut: true };

    await this.db.withTransaction(async (client) => {
      let targetFamilyId: string | undefined;
      let targetUserId: string | undefined;
      if (hasRefresh) {
        const found = await client.query<{ family_id: string; user_id: string }>(
          `SELECT family_id, user_id FROM user_sessions WHERE refresh_token_hash = $1 LIMIT 1`,
          [hashRefreshToken(refreshToken)],
        );
        const row = found.rows[0];
        if (row && (!hasSession || row.user_id === input.userId)) {
          targetFamilyId = row.family_id;
          targetUserId = row.user_id;
        }
      }
      if (!targetFamilyId && hasSession) {
        const found = await client.query<{ family_id: string; user_id: string }>(
          `SELECT family_id, user_id FROM user_sessions WHERE id = $1 AND user_id = $2 LIMIT 1`,
          [input.sessionId, input.userId],
        );
        if (found.rows[0]) {
          targetFamilyId = found.rows[0].family_id;
          targetUserId = found.rows[0].user_id;
        }
      }
      if (!targetFamilyId || !targetUserId) return;

      // Acquire the same family lock used by refresh() so concurrent replacements are revoked too.
      await client.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
        [`session-family:${targetFamilyId}`],
      );
      const updated = await client.query<{ family_id: string }>(
        `UPDATE user_sessions
            SET revoked_at = now(), revoked_reason = 'LOGOUT'
          WHERE user_id = $1 AND family_id = $2 AND revoked_at IS NULL
          RETURNING family_id`,
        [targetUserId, targetFamilyId],
      );
      if (updated.rowCount) {
        await client.query(
          `INSERT INTO audit_logs (actor_ref, action, entity_type, entity_id, details)
           VALUES ($1, 'LOGOUT', 'user_session_family', $2, '{}'::jsonb)`,
          [targetUserId, targetFamilyId],
        );
      }
    });
    return { loggedOut: true };
  }
}
