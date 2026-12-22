import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseService } from '../database/database.service';
import { MailerService } from '../mail/mailer.service';
import { assertValidEmail, assertValidPassword, AuthService, authError, normalizeEmail } from './auth.service';

/** Same response whether or not the email belongs to an account. */
export const RESET_REQUEST_ACCEPTED = {
  accepted: true,
  code: 'RESET_REQUESTED',
  message: 'If an account exists for this email, password reset instructions have been sent. Check your inbox and spam folder.',
} as const;

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/; // 32 random bytes, base64url
const RESEND_COOLDOWN_SECONDS = 60;
export type ResetDispatchOutcome = 'sent' | 'no_account' | 'cooldown' | 'not_configured' | 'send_failed';

export function hashResetToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function resetTokenTtlMinutes(): number {
  const raw = process.env.PASSWORD_RESET_TTL_MINUTES?.trim();
  if (!raw) return 30;
  const minutes = Number(raw);
  return Number.isInteger(minutes) && minutes >= 5 && minutes <= 60 ? minutes : 30;
}

function invalidToken(): BadRequestException {
  return new BadRequestException({ statusCode: 400, ...authError('RESET_TOKEN_INVALID',
    'This reset code is invalid, expired or already used. Request a new one.') });
}

@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger('PasswordReset');

  constructor(
    private readonly db: DatabaseService,
    private readonly auth: AuthService,
    private readonly mailer: MailerService,
  ) {}

  /**
   * Always answers the same way. Lookup and email delivery run after the response so the
   * response time does not reveal whether the account exists.
   */
  request(input: { email?: unknown }): typeof RESET_REQUEST_ACCEPTED {
    const email = normalizeEmail(input?.email);
    assertValidEmail(email);
    void this.dispatch(email).catch((error: unknown) => {
      this.logger.error(`Password reset dispatch failed (${error instanceof Error ? error.name : 'unknown error'})`);
    });
    return RESET_REQUEST_ACCEPTED;
  }

  /** Issues a token and emails it. Exposed for tests; never returns the token. */
  async dispatch(email: string): Promise<ResetDispatchOutcome> {
    const resetUrl = process.env.PASSWORD_RESET_URL?.trim();
    if (!this.mailer.isConfigured() || !resetUrl) {
      this.logger.warn('Password reset requested but email delivery is not configured '
        + '(EMAIL_PROVIDER, RESEND_API_KEY, EMAIL_FROM, PASSWORD_RESET_URL). No email was sent.');
      return 'not_configured';
    }

    const users = await this.db.query<{ id: string }>(
      `SELECT id FROM app_users WHERE email=$1 AND status='ACTIVE' AND password_hash IS NOT NULL`, [email]);
    const userId = users.rows[0]?.id;
    if (!userId) return 'no_account';

    let token = '';
    let tokenHash = '';
    const ttl = resetTokenTtlMinutes();
    const outcome = await this.db.withTransaction(async (client) => {
      // Serialize reset requests for this account. The second request waits, then sees
      // the first request's token and observes the cooldown.
      const locked = await client.query<{ id: string }>(
        `SELECT id FROM app_users WHERE id=$1 AND status='ACTIVE' AND password_hash IS NOT NULL FOR UPDATE`, [userId]);
      if (locked.rows.length === 0) return 'no_account' as const;

      const recent = await client.query(
        `SELECT 1 FROM password_reset_tokens WHERE user_id=$1 AND created_at > now() - make_interval(secs => $2)`,
        [userId, RESEND_COOLDOWN_SECONDS]);
      if (recent.rows.length > 0) return 'cooldown' as const;

      token = randomBytes(32).toString('base64url');
      tokenHash = hashResetToken(token);
      // Only the newest code is valid.
      await client.query(`UPDATE password_reset_tokens SET used_at=now() WHERE user_id=$1 AND used_at IS NULL`, [userId]);
      await client.query(
        `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, now() + make_interval(mins => $3))`,
        [userId, tokenHash, ttl]);
      return 'issued' as const;
    });
    if (outcome !== 'issued') return outcome;
    if (!token || !tokenHash) throw new Error('Password reset token was not created.');

    // The token travels in the URL fragment (#), which browsers never send to servers or logs.
    const link = `${resetUrl.replace(/#.*$/, '')}#reset=${token}`;
    try {
      await this.mailer.send({
        to: email,
        subject: 'SApay Demo — إعادة تعيين كلمة المرور / Reset your password',
        text: [
          'طلبت إعادة تعيين كلمة مرور حسابك في SApay التجريبي.',
          `افتح الرابط التالي خلال ${ttl} دقيقة، أو انسخ الرمز والصقه في التطبيق:`,
          link, '', `الرمز: ${token}`, '',
          'You asked to reset your SApay demo password.',
          `Open the link within ${ttl} minutes, or copy the code into the app:`,
          link, '', `Code: ${token}`, '',
          'إذا لم تطلب ذلك فتجاهل هذه الرسالة. / If you did not ask for this, ignore this email.',
        ].join('\n'),
        html: `<div dir="rtl" lang="ar"><p>طلبت إعادة تعيين كلمة مرور حسابك في SApay التجريبي.</p>`
          + `<p>افتح الرابط خلال ${ttl} دقيقة، أو انسخ الرمز والصقه في التطبيق.</p></div>`
          + `<div dir="ltr" lang="en"><p>You asked to reset your SApay demo password. Use the link within ${ttl} minutes, or copy the code into the app.</p></div>`
          + `<p><a href="${link}">إعادة تعيين كلمة المرور / Reset password</a></p>`
          + `<p dir="ltr"><code>${token}</code></p>`
          + `<p>إذا لم تطلب ذلك فتجاهل هذه الرسالة. / If you did not ask for this, ignore this email.</p>`,
      });
      return 'sent';
    } catch (error) {
      await this.db.query(`UPDATE password_reset_tokens SET used_at=now() WHERE token_hash=$1`, [tokenHash]);
      this.logger.error(`Password reset email could not be sent (${error instanceof Error ? error.message : 'unknown error'})`);
      return 'send_failed';
    }
  }

  async confirm(input: { token?: unknown; password?: unknown }) {
    const token = typeof input?.token === 'string' ? input.token.trim() : '';
    if (!TOKEN_PATTERN.test(token)) throw invalidToken();
    const password = input?.password;
    assertValidPassword(password);
    const passwordHash = await this.auth.hashPassword(password);
    const tokenHash = hashResetToken(token);

    // Read the owner without locking so both reset flows acquire locks in the same order:
    // app_users first, then password_reset_tokens. The token is revalidated after the lock.
    const owner = await this.db.query<{ user_id: string }>(
      `SELECT user_id FROM password_reset_tokens
        WHERE token_hash=$1 AND used_at IS NULL AND expires_at > now()`, [tokenHash]);
    const userId = owner.rows[0]?.user_id;
    if (!userId) throw invalidToken();

    await this.db.withTransaction(async (client) => {
      const lockedUser = await client.query<{ id: string }>(
        `SELECT id FROM app_users WHERE id=$1 AND status='ACTIVE' FOR UPDATE`, [userId]);
      if (lockedUser.rows.length === 0) throw invalidToken();
      // Atomic single use: only one request can flip used_at from NULL.
      const used = await client.query<{ user_id: string }>(
        `UPDATE password_reset_tokens SET used_at=now()
          WHERE token_hash=$1 AND user_id=$2 AND used_at IS NULL AND expires_at > now() RETURNING user_id`, [tokenHash, userId]);
      if (!used.rows[0]?.user_id) throw invalidToken();
      // Only the password hash changes; email, wallets and ledger data are not touched.
      const updated = await client.query(
        `UPDATE app_users SET password_hash=$2 WHERE id=$1 AND status='ACTIVE' RETURNING id`, [userId, passwordHash]);
      if (updated.rows.length === 0) throw invalidToken();
      await client.query(`UPDATE password_reset_tokens SET used_at=now() WHERE user_id=$1 AND used_at IS NULL`, [userId]);
      // Revoke every active session immediately so old access/refresh tokens stop working.
      await client.query(
        `UPDATE user_sessions SET revoked_at=now(), revoked_reason='PASSWORD_RESET' WHERE user_id=$1 AND revoked_at IS NULL`,
        [userId],
      );
      await client.query(
        `INSERT INTO audit_logs (actor_ref, action, entity_type, entity_id, details)
         VALUES ($1, 'PASSWORD_RESET_COMPLETED', 'app_user', $1, '{}'::jsonb)`,
        [userId],
      );
    });
    return { reset: true, code: 'PASSWORD_RESET', message: 'Your password was updated. Sign in with your new password.' };
  }
}
