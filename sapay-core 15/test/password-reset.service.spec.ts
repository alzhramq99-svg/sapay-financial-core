import { Logger } from '@nestjs/common';
import { AuthService } from '../src/auth/auth.service';
import { hashResetToken, PasswordResetService, RESET_REQUEST_ACCEPTED } from '../src/auth/password-reset.service';

type User = { id: string; email: string; status: string; password_hash: string | null };
type Token = { user_id: string; token_hash: string; expires_at: number; used_at: number | null; created_at: number };
type Session = { id: string; family_id: string; user_id: string; refresh_token_hash: string; expires_at: number; revoked_at: number | null; revoked_reason: string | null };

/** In-memory stand-in for the SQL used by AuthService/PasswordResetService. */
class FakeDb {
  users: User[] = [];
  tokens: Token[] = [];
  sessions: Session[] = [];
  statements: string[] = [];
  now = () => Date.now();

  async query(sqlRaw: string, params: any[] = []) {
    const sql = sqlRaw.replace(/\s+/g, ' ').trim();
    this.statements.push(sql);
    const rows = (r: any[]) => ({ rows: r, rowCount: r.length });
    if (sql.startsWith('SELECT id FROM app_users WHERE email=$1')) {
      return rows(this.users.filter((u) => u.email === params[0] && u.status === 'ACTIVE' && u.password_hash).map((u) => ({ id: u.id })));
    }
    if (sql.startsWith("SELECT id FROM app_users WHERE id=$1 AND status='ACTIVE' AND password_hash IS NOT NULL FOR UPDATE")) {
      return rows(this.users.filter((u) => u.id === params[0] && u.status === 'ACTIVE' && u.password_hash).map((u) => ({ id: u.id })));
    }
    if (sql.startsWith("SELECT id FROM app_users WHERE id=$1 AND status='ACTIVE' FOR UPDATE")) {
      return rows(this.users.filter((u) => u.id === params[0] && u.status === 'ACTIVE').map((u) => ({ id: u.id })));
    }
    if (sql.startsWith('SELECT id,email,password_hash FROM app_users')) {
      return rows(this.users.filter((u) => u.email === params[0] && u.status === 'ACTIVE'));
    }
    if (sql.startsWith('INSERT INTO user_sessions')) {
      const id = `sess-${this.sessions.length + 1}`;
      this.sessions.push({ id, family_id: id, user_id: params[0], refresh_token_hash: params[1], expires_at: this.now() + params[2] * 1000, revoked_at: null, revoked_reason: null });
      return rows([{ id }]);
    }
    if (sql.startsWith("UPDATE user_sessions SET revoked_at=now(), revoked_reason='PASSWORD_RESET' WHERE user_id=$1 AND revoked_at IS NULL")) {
      this.sessions.filter((s) => s.user_id === params[0] && s.revoked_at === null).forEach((s) => { s.revoked_at = this.now(); s.revoked_reason = 'PASSWORD_RESET'; });
      return rows([]);
    }
    if (sql.startsWith('INSERT INTO audit_logs')) {
      return rows([]);
    }
    if (sql.startsWith('SELECT user_id FROM password_reset_tokens WHERE token_hash=$1')) {
      const token = this.tokens.find((t) => t.token_hash === params[0] && t.used_at === null && t.expires_at > this.now());
      return rows(token ? [{ user_id: token.user_id }] : []);
    }
    if (sql.startsWith('SELECT 1 FROM password_reset_tokens WHERE user_id=$1 AND created_at >')) {
      return rows(this.tokens.filter((t) => t.user_id === params[0] && t.created_at > this.now() - params[1] * 1000).map(() => ({ '?column?': 1 })));
    }
    if (sql.startsWith('UPDATE password_reset_tokens SET used_at=now() WHERE user_id=$1 AND used_at IS NULL')) {
      this.tokens.filter((t) => t.user_id === params[0] && t.used_at === null).forEach((t) => { t.used_at = this.now(); });
      return rows([]);
    }
    if (sql.startsWith('INSERT INTO password_reset_tokens')) {
      const createdAt = this.now();
      this.tokens.push({ user_id: params[0], token_hash: params[1], expires_at: createdAt + params[2] * 60_000, used_at: null, created_at: createdAt });
      return rows([]);
    }
    if (sql.includes('WHERE token_hash=$1 AND user_id=$2 AND used_at IS NULL AND expires_at > now() RETURNING user_id')) {
      const t = this.tokens.find((x) => x.token_hash === params[0] && x.user_id === params[1] && x.used_at === null && x.expires_at > this.now());
      if (!t) return rows([]);
      t.used_at = this.now();
      return rows([{ user_id: t.user_id }]);
    }
    if (sql.startsWith('UPDATE password_reset_tokens SET used_at=now() WHERE token_hash=$1')) {
      this.tokens.filter((t) => t.token_hash === params[0]).forEach((t) => { t.used_at = this.now(); });
      return rows([]);
    }
    if (sql.startsWith('UPDATE app_users SET password_hash=$2 WHERE id=$1')) {
      const u = this.users.find((x) => x.id === params[0] && x.status === 'ACTIVE');
      if (!u) return rows([]);
      u.password_hash = params[1];
      return rows([{ id: u.id }]);
    }
    throw new Error(`Unexpected SQL in test: ${sql}`);
  }

  private transactionTail: Promise<void> = Promise.resolve();

  async withTransaction<T>(work: (client: { query: FakeDb['query'] }) => Promise<T>): Promise<T> {
    const previous = this.transactionTail;
    let release!: () => void;
    this.transactionTail = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    const snapshot = JSON.stringify({ users: this.users, tokens: this.tokens, sessions: this.sessions });
    try {
      return await work({ query: (sql: string, params?: any[]) => this.query(sql, params) });
    } catch (error) {
      const restored = JSON.parse(snapshot);
      this.users = restored.users;
      this.tokens = restored.tokens;
      this.sessions = restored.sessions;
      throw error;
    } finally {
      release();
    }
  }
}

describe('PasswordResetService', () => {
  const ENV = ['EMAIL_PROVIDER', 'RESEND_API_KEY', 'EMAIL_FROM', 'PASSWORD_RESET_URL', 'PASSWORD_RESET_TTL_MINUTES', 'AUTH_TOKEN_SECRET'];
  let db: FakeDb;
  let auth: AuthService;
  let mailer: { isConfigured: jest.Mock; send: jest.Mock };
  let service: PasswordResetService;
  let logs: string[];

  beforeEach(async () => {
    process.env.AUTH_TOKEN_SECRET = 'unit-test-secret-that-is-long-enough-123456';
    process.env.PASSWORD_RESET_URL = 'https://sapay.example/';
    db = new FakeDb();
    auth = new AuthService(db as any);
    mailer = { isConfigured: jest.fn(() => true), send: jest.fn(async () => undefined) };
    service = new PasswordResetService(db as any, auth, mailer as any);
    db.users.push({ id: 'u1', email: 'saad@example.com', status: 'ACTIVE', password_hash: await auth.hashPassword('old-password-123') });
    logs = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation((...args: any[]) => { logs.push(String(args[0])); });
    }
  });
  afterEach(() => { jest.restoreAllMocks(); for (const key of ENV) delete process.env[key]; });

  const sentToken = () => /Code: ([A-Za-z0-9_-]{43})/.exec(mailer.send.mock.calls.at(-1)[0].text)![1]!;

  it('answers identically for registered and unknown emails', async () => {
    const spy = jest.spyOn(service, 'dispatch').mockResolvedValue('sent');
    expect(service.request({ email: 'saad@example.com' })).toEqual(RESET_REQUEST_ACCEPTED);
    expect(service.request({ email: 'nobody@example.com' })).toEqual(RESET_REQUEST_ACCEPTED);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('rejects a malformed email without revealing anything about accounts', () => {
    let thrown: any;
    try { service.request({ email: 'not-an-email' }); } catch (error) { thrown = error; }
    expect(thrown?.getStatus()).toBe(400);
    expect(thrown?.getResponse()).toMatchObject({ code: 'INVALID_EMAIL' });
  });

  it('stores only a hash of a random single-use token and emails the token', async () => {
    expect(await service.dispatch('saad@example.com')).toBe('sent');
    const token = sentToken();
    expect(db.tokens).toHaveLength(1);
    expect(db.tokens[0]!.token_hash).toBe(hashResetToken(token));
    expect(db.tokens[0]!.token_hash).not.toContain(token);
    expect(JSON.stringify(db.tokens)).not.toContain(token);
    expect(mailer.send.mock.calls[0][0].text).toContain(`https://sapay.example/#reset=${token}`);
    const ttlMs = db.tokens[0]!.expires_at - db.tokens[0]!.created_at;
    expect(ttlMs).toBe(30 * 60_000);
  });

  it('sends nothing for unknown emails', async () => {
    expect(await service.dispatch('nobody@example.com')).toBe('no_account');
    expect(mailer.send).not.toHaveBeenCalled();
    expect(db.tokens).toHaveLength(0);
  });

  it('does nothing and warns (without secrets) when email delivery is not configured', async () => {
    mailer.isConfigured.mockReturnValue(false);
    expect(await service.dispatch('saad@example.com')).toBe('not_configured');
    expect(db.statements).toHaveLength(0);
    expect(logs.join('\n')).toContain('not configured');
  });

  it('serializes concurrent reset requests and issues only one valid code', async () => {
    const outcomes = await Promise.all([
      service.dispatch('saad@example.com'),
      service.dispatch('saad@example.com'),
    ]);
    expect(outcomes.sort()).toEqual(['cooldown', 'sent']);
    expect(db.tokens).toHaveLength(1);
    expect(mailer.send).toHaveBeenCalledTimes(1);
  });

  it('throttles repeated requests for the same account', async () => {
    expect(await service.dispatch('saad@example.com')).toBe('sent');
    expect(await service.dispatch('saad@example.com')).toBe('cooldown');
    expect(mailer.send).toHaveBeenCalledTimes(1);
  });

  it('invalidates the previous code when a new one is issued', async () => {
    await service.dispatch('saad@example.com');
    const first = sentToken();
    db.tokens[0]!.created_at -= 61_000; // past the resend cooldown
    await service.dispatch('saad@example.com');
    await expect(service.confirm({ token: first, password: 'brand-new-password-1' }))
      .rejects.toMatchObject({ response: { code: 'RESET_TOKEN_INVALID' } });
    await expect(service.confirm({ token: sentToken(), password: 'brand-new-password-1' })).resolves.toMatchObject({ reset: true });
  });

  it('resets the password once, revokes existing sessions, and prevents code reuse', async () => {
    await auth.login({ email: 'saad@example.com', password: 'old-password-123' });
    expect(db.sessions).toHaveLength(1);
    expect(db.sessions[0]!.revoked_at).toBeNull();
    await service.dispatch('saad@example.com');
    const token = sentToken();
    await expect(service.confirm({ token, password: 'brand-new-password-1' })).resolves.toMatchObject({ reset: true, code: 'PASSWORD_RESET' });
    expect(db.sessions[0]!.revoked_at).not.toBeNull();
    expect(db.sessions[0]!.revoked_reason).toBe('PASSWORD_RESET');
    await expect(auth.login({ email: 'saad@example.com', password: 'brand-new-password-1' })).resolves.toMatchObject({ user: { id: 'u1' } });
    await expect(auth.login({ email: 'saad@example.com', password: 'old-password-123' })).rejects.toMatchObject({ response: { code: 'INVALID_CREDENTIALS' } });
    await expect(service.confirm({ token, password: 'another-password-22' }))
      .rejects.toMatchObject({ response: { code: 'RESET_TOKEN_INVALID' } });
    expect(db.users[0]!.email).toBe('saad@example.com');
  });

  it('rejects an expired code and leaves the password unchanged', async () => {
    await service.dispatch('saad@example.com');
    const token = sentToken();
    const before = db.users[0]!.password_hash;
    db.tokens[0]!.expires_at = Date.now() - 1;
    await expect(service.confirm({ token, password: 'brand-new-password-1' }))
      .rejects.toMatchObject({ response: { code: 'RESET_TOKEN_INVALID' } });
    expect(db.users[0]!.password_hash).toBe(before);
  });

  it('rejects malformed codes and weak passwords without consuming a valid code', async () => {
    await service.dispatch('saad@example.com');
    const token = sentToken();
    await expect(service.confirm({ token: 'short', password: 'brand-new-password-1' }))
      .rejects.toMatchObject({ response: { code: 'RESET_TOKEN_INVALID' } });
    await expect(service.confirm({ token, password: 'short' })).rejects.toMatchObject({ response: { code: 'WEAK_PASSWORD' } });
    expect(db.tokens[0]!.used_at).toBeNull();
    await expect(service.confirm({ token, password: 'brand-new-password-1' })).resolves.toMatchObject({ reset: true });
  });

  it('invalidates the code if the email cannot be sent', async () => {
    mailer.send.mockRejectedValue(new Error('Email provider responded with HTTP 500'));
    expect(await service.dispatch('saad@example.com')).toBe('send_failed');
    expect(db.tokens[0]!.used_at).not.toBeNull();
  });

  it('never logs tokens, email addresses or passwords', async () => {
    await service.dispatch('saad@example.com');
    const token = sentToken();
    await service.confirm({ token, password: 'brand-new-password-1' });
    mailer.send.mockRejectedValue(new Error('Email provider responded with HTTP 500'));
    db.tokens.forEach((t) => { t.created_at -= 61_000; });
    await service.dispatch('saad@example.com');
    const all = logs.join('\n');
    expect(all).not.toContain(token);
    expect(all).not.toContain('saad@example.com');
    expect(all).not.toContain('brand-new-password-1');
  });
});
