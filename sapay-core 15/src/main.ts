import 'dotenv/config';
import 'reflect-metadata';
import { json, static as serveStatic } from 'express';
import { join } from 'path';
const helmet = require('helmet') as () => (req: any, res: any, next: (error?: Error) => void) => void;
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { parseTrustProxyHops } from './security/trust-proxy';

function isLocalOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    return ['http:', 'https:'].includes(parsed.protocol) && ['localhost', '127.0.0.1', '::1'].includes(host);
  } catch {
    return false;
  }
}

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  // Behind a reverse proxy (Render), req.ip is the proxy address unless Express trusts
  // that proxy. Trust is opt-in and limited to an explicit number of hops so a client
  // cannot spoof its address with its own X-Forwarded-For header.
  const trustProxyHops = parseTrustProxyHops(process.env.TRUST_PROXY_HOPS);
  if (trustProxyHops > 0) app.getHttpAdapter().getInstance().set('trust proxy', trustProxyHops);
  app.setGlobalPrefix('api');
  const allowedOrigins = new Set([
    'https://sapay-api.onrender.com',
    'https://localhost',
    'http://localhost',
    'capacitor://localhost',
    'https://sapay-financial-core.vercel.app',
    'https://sapay-financial-core-saad-ali5.vercel.app',
    'https://sapay-financial-core-git-main-saad-ali5.vercel.app',
    'https://preview-5ff9da3c1ceb6ae4.codeagent-mobile.com',
    'https://preview-452ee9a41b3a2935.codeagent-mobile.com',
  ]);
  app.enableCors({
    origin: (origin: string | undefined, callback: (error: Error | null, allow?: boolean) => void) => {
      const isProjectPreview = Boolean(origin && /^https:\/\/sapay-financial-core-[a-z0-9-]+-saad-ali5\.vercel\.app$/.test(origin));
      if (!origin || allowedOrigins.has(origin) || isProjectPreview || isLocalOrigin(origin)) callback(null, true);
      else callback(null, false);
    },
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key'],
    credentials: false,
  });
  app.use(helmet());
  app.use(json({ limit: '32kb' }));
  app.use(serveStatic(join(process.cwd(), 'public'), { index: 'index.html', dotfiles: 'deny' }));
  app.enableShutdownHooks();
  const port = Number(process.env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535.');
  }
  // Render routes external traffic to the container interface, so loopback binding
  // would make an otherwise healthy process unreachable from the public service URL.
  const host = process.env.APP_HOST?.trim() || '127.0.0.1';
  await app.listen(port, host);
}
void bootstrap();
