import { Injectable, NestMiddleware } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { NextFunction, Request, Response } from 'express';

type Bucket = { count: number; resetAt: number };
const buckets = new Map<string, Bucket>();
const WINDOW_MS = 60_000;
export const RATE_LIMIT_MAX_BUCKETS = 10_000;
export const RATE_LIMIT_MAX_ACCOUNT_BUCKETS = RATE_LIMIT_MAX_BUCKETS / 2;
const API_LIMIT = 120;
let accountBucketCount = 0;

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

function deleteBucket(key: string): void {
  if (buckets.delete(key) && key.startsWith('acct:')) accountBucketCount -= 1;
}

/** Keep the cache bounded without turning memory pressure into a service-wide 429. */
function makeRoomForBucket(): void {
  if (buckets.size < RATE_LIMIT_MAX_BUCKETS) return;
  // Prefer evicting an IP bucket so account-specific brute-force protection survives
  // source-IP churn. Account buckets are separately capped below half the total.
  for (const key of buckets.keys()) {
    if (key.startsWith('ip:')) { deleteBucket(key); return; }
  }
  const oldest = buckets.keys().next().value as string | undefined;
  if (oldest) deleteBucket(oldest);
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
    const path = rawPath.toLowerCase().replace(/\/+$/, '') || '/';
    const isAuth = path === '/api/auth' || path.startsWith('/api/auth/');
    // req.ip honours Express "trust proxy", which is off unless TRUST_PROXY_HOPS is set.
    // That prevents clients from spoofing X-Forwarded-For to evade per-IP limits.
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();

    if (++requestsSinceSweep >= 256) {
      for (const [bucketKey, bucket] of buckets) {
        if (bucket.resetAt <= now) deleteBucket(bucketKey);
      }
      requestsSinceSweep = 0;
    }

    const checks: Array<[string, number]> = isAuth
      ? [[`ip:${ip}:${path}`, AUTH_PER_IP_LIMIT]]
      : [[`ip:${ip}:api`, API_LIMIT]];
    const account = isAuth ? accountKey(req.body) : null;
    if (account) {
      const key = `acct:${account}:${path}`;
      // Once the account cache is full, keep enforcing existing account buckets and
      // rely on the IP bucket for new accounts until expired entries are swept.
      if (buckets.has(key) || accountBucketCount < RATE_LIMIT_MAX_ACCOUNT_BUCKETS) {
        checks.push([key, AUTH_PER_ACCOUNT_LIMIT]);
      }
    }

    for (const [key, limit] of checks) {
      let bucket = buckets.get(key);
      if (!bucket || bucket.resetAt <= now) {
        if (bucket) deleteBucket(key);
        makeRoomForBucket();
        bucket = { count: 0, resetAt: now + WINDOW_MS };
        buckets.set(key, bucket);
        if (key.startsWith('acct:')) accountBucketCount += 1;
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
  accountBucketCount = 0;
  requestsSinceSweep = 0;
}
