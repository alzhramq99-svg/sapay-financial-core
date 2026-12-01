import { MailerService } from '../src/mail/mailer.service';

describe('MailerService', () => {
  const ENV = ['EMAIL_PROVIDER', 'RESEND_API_KEY', 'EMAIL_FROM'];
  afterEach(() => { for (const key of ENV) delete process.env[key]; });
  const message = { to: 'saad@example.com', subject: 's', text: 't', html: '<p>h</p>' };

  it('is not configured until provider, API key and sender are all set', () => {
    const mailer = new MailerService();
    expect(mailer.isConfigured()).toBe(false);
    process.env.EMAIL_PROVIDER = 'resend';
    process.env.RESEND_API_KEY = 're_test_key';
    expect(mailer.isConfigured()).toBe(false);
    process.env.EMAIL_FROM = 'SApay Demo <no-reply@example.com>';
    expect(mailer.isConfigured()).toBe(true);
  });

  it('refuses to send when not configured', async () => {
    await expect(new MailerService().send(message)).rejects.toThrow('not configured');
  });

  it('sends through the Resend HTTP API with the key only in the Authorization header', async () => {
    Object.assign(process.env, { EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 're_test_key', EMAIL_FROM: 'SApay <no-reply@example.com>' });
    const mailer = new MailerService();
    const fetchMock = jest.fn(async () => ({ ok: true, status: 200 }) as Response);
    mailer.fetchImpl = fetchMock as any;
    await mailer.send(message);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.resend.com/emails');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer re_test_key');
    expect(String(init.body)).not.toContain('re_test_key');
    expect(JSON.parse(String(init.body))).toMatchObject({ from: 'SApay <no-reply@example.com>', to: ['saad@example.com'] });
  });

  it('reports provider failures by status code only', async () => {
    Object.assign(process.env, { EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 're_test_key', EMAIL_FROM: 'a@example.com' });
    const mailer = new MailerService();
    mailer.fetchImpl = (async () => ({ ok: false, status: 422, text: async () => 'echo re_test_key' })) as any;
    await expect(mailer.send(message)).rejects.toThrow('Email provider responded with HTTP 422');
  });
});
