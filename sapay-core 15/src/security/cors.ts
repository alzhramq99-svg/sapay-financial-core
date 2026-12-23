const DEFAULT_ALLOWED_ORIGINS = [
  'https://sapay-api.onrender.com',
  'https://localhost',
  'http://localhost',
  'capacitor://localhost',
  'https://sapay-financial-core.vercel.app',
  'https://sapay-financial-core-saad-ali5.vercel.app',
  'https://sapay-financial-core-git-main-saad-ali5.vercel.app',
];

const VERCEL_PREVIEW_PATTERN = /^https:\/\/sapay-financial-core-[a-z0-9-]+-saad-ali5\.vercel\.app$/;

function normalizeOrigin(raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Invalid origin in CORS_ALLOWED_ORIGINS: ${raw}`);
  }
  const allowedProtocols = ['https:', 'http:', 'capacitor:'];
  const hasPath = parsed.protocol === 'capacitor:'
    ? parsed.pathname !== '' && parsed.pathname !== '/'
    : parsed.pathname !== '/';
  if (!allowedProtocols.includes(parsed.protocol) || parsed.username || parsed.password || hasPath || parsed.search || parsed.hash) {
    throw new Error(`CORS_ALLOWED_ORIGINS entries must be bare origins without path, query, fragment, or credentials: ${raw}`);
  }
  return parsed.protocol === 'capacitor:' ? `${parsed.protocol}//${parsed.host.toLowerCase()}` : parsed.origin;
}

export function isLocalOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    return ['http:', 'https:'].includes(parsed.protocol) && ['localhost', '127.0.0.1', '::1'].includes(host);
  } catch {
    return false;
  }
}

export function parseAllowedOrigins(envValue: string | undefined): Set<string> {
  const allowed = new Set<string>(DEFAULT_ALLOWED_ORIGINS);
  if (!envValue?.trim()) return allowed;
  for (const entry of envValue.split(',')) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    allowed.add(normalizeOrigin(trimmed));
  }
  return allowed;
}

export function createCorsOriginChecker(options: {
  extraOriginsEnv?: string;
  nodeEnv?: string;
  allowLocalhostEnv?: string;
} = {}) {
  const allowedOrigins = parseAllowedOrigins(options.extraOriginsEnv);
  const allowAnyLocalPort =
    options.nodeEnv !== 'production' || options.allowLocalhostEnv?.trim().toLowerCase() === 'true';

  return (origin: string | undefined, callback: (error: Error | null, allow?: boolean) => void): void => {
    if (!origin) {
      callback(null, true);
      return;
    }
    if (allowedOrigins.has(origin) || VERCEL_PREVIEW_PATTERN.test(origin) || (allowAnyLocalPort && isLocalOrigin(origin))) {
      callback(null, true);
      return;
    }
    callback(null, false);
  };
}
