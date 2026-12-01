import { Injectable } from '@nestjs/common';

export type OutgoingEmail = { to: string; subject: string; text: string; html: string };

/**
 * Transactional email through an HTTP provider configured only by environment variables.
 * Supported provider: Resend (HTTPS API; no SMTP ports needed on Render).
 *
 *   EMAIL_PROVIDER   = resend
 *   RESEND_API_KEY   = secret API key (set in Render / GitHub secrets, never in the repo)
 *   EMAIL_FROM       = verified sender, e.g. "SApay Demo <no-reply@example.com>"
 *
 * Nothing secret is logged: not the API key, not recipients, not message bodies.
 */
@Injectable()
export class MailerService {
  /** Replaceable in unit tests; no constructor parameters so Nest DI stays simple. */
  fetchImpl: typeof fetch = (...args) => globalThis.fetch(...args);

  isConfigured(): boolean {
    return process.env.EMAIL_PROVIDER?.trim().toLowerCase() === 'resend'
      && Boolean(process.env.RESEND_API_KEY?.trim())
      && Boolean(process.env.EMAIL_FROM?.trim());
  }

  async send(message: OutgoingEmail): Promise<void> {
    if (!this.isConfigured()) throw new Error('Email delivery is not configured');
    const response = await this.fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY!.trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM!.trim(),
        to: [message.to],
        subject: message.subject,
        text: message.text,
        html: message.html,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`Email provider responded with HTTP ${response.status}`);
  }
}
