import { Injectable, NestMiddleware } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { NextFunction, Request, Response } from 'express';

type Bucket = { count: number; resetAt: number };
const buckets = new Map<string, Bucket>();
const WINDOW_MS = 60_000;
const MAX_BUCKETS = 10_000;
const API_LIMIT = 120;

/**
 * Auth endpoints are limited on two independent keys, each per endpoint:
 *  - per account (the normalized email in the body): 5 attempts per minute, which is
 *    what protects a single account against password guessing;
 *  - per client IP: 30 attempts per minute, which bounds password spraying across
 *    many accounts from one client.
 *
 * Before this change the only key was `IP + path` with a limit of 5. Behind Render's
 * proxy every client arrives from the proxy's address unless `TRUST_PROXY_HOPS` is
 * configured (see main.ts), so all users together shared 5 logins and 5 registrations
 * per minute. Per-account limits keep the same protection for each account whether or
 * not the real client IP is known.
 *
 * Buckets are per endpoint, so failed logins never block registration or a password
 * reset (and vice versa).
 */
export const AUTH_PER_ACCOUNT_LIMIT = 5;
export const AUTH_PER_IP_LIMIT = 30;
let requestsSinceSweep = 0;

function accountKey(body: unknown): string | null {
  const email = (body as { email?: unknown } | undefined)?.email;
  if (typeof email !== 'string') return null;
  const normalized = email.trim().toLowerCase();
  if (!normalized || normalized.length > 254) return null;
  // Hash so raw email addresses are not kept in process memory.
  return createHash('sha256').update(normalized).digest('base64url').slice(0, 22);
}

function reject(res: Response, retryAfter: number, message: string): void {
  res.setHeader('Retry-After', String(retryAfter));
  res.status(429).json({ statusCode: 429, code: 'RATE_LIMITED', message, retryAfterSeconds: retryAfter });
}

@Injectable()
export class RateLimitMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction): void {
    // CORS preflight carries no credentials and is answered by the CORS layer.
    if (req.method === 'OPTIONS') { next(); return; }

    const rawPath = req.originalUrl.split('?')[0] || '/';
    // Express treats paths as case-insensitive and ignores a trailing slash by default.
    // Use one canonical limiter key for every spelling that reaches the same handler.
    const path = rawPath.toLowerCase().replace(/\\/+$/, '') || '/';
    const isAuth = path === '/api/auth' || path.startsWith('/api/auth/');
    // req.ip honours Express "trust proxy", which is off unless TRUST_PROXY_HOPS is set.
    // That prevents clients from spoofing X-Forwarded-For to evade per-IP limits.
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();

    if (++requestsSinceSweep >= 256 || buckets.size >= MAX_BUCKETS) {
      for (const [bucketKey, bucket] of buckets) {
        if (bucket.resetAt <= now) buckets.delete(bucketKey);
      }
      requestsSinceSweep = 0;
    }

    const checks: Array<[string, number]> = isAuth
      ? [[`ip:${ip}:${path}`, AUTH_PER_IP_LIMIT]]
      : [[`ip:${ip}:api`, API_LIMIT]];
    const account = isAuth ? accountKey(req.body) : null;
    if (account) checks.push([`acct:${account}:${path}`, AUTH_PER_ACCOUNT_LIMIT]);

    // Check capacity before mutating any bucket so a rejected request cannot partially
    // consume a key or allocate an account bucket after the IP limit is already reached.
    const newBucketCount = checks.filter(([key]) => !buckets.has(key)).length;
    if (buckets.size + newBucketCount > MAX_BUCKETS) {
      reject(res, 60, 'Rate limit capacity reached; retry shortly');
      return;
    }

    for (const [key, limit] of checks) {
      let bucket = buckets.get(key);
      if (!bucket || bucket.resetAt <= now) {
        bucket = { count: 0, resetAt: now + WINDOW_MS };
        buckets.set(key, bucket);
      }
      bucket.count += 1;
      if (bucket.count > limit) {
        const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
        reject(res, retryAfter, `Too many attempts. Try again in ${retryAfter} seconds.`);
        // Auth checks put IP first. Once it blocks, do not create or increment an
        // account bucket for this rejected request.
        return;
      }
    }
    next();
  }
}

/** Test helper: clears all in-memory buckets. */
export function resetRateLimitBucketsForTests(): void {
  buckets.clear();
  requestsSinceSweep = 0;
}
