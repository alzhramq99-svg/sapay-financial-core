import 'dotenv/config';
import 'reflect-metadata';
import { json, static as serveStatic } from 'express';
import { join } from 'path';
const helmet = require('helmet') as () => (req: any, res: any, next: (error?: Error) => void) => void;
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { parseTrustProxyHops } from './security/trust-proxy';
import { createCorsOriginChecker } from './security/cors';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  // Behind a reverse proxy (Render), req.ip is the proxy address unless Express trusts
  // that proxy. Trust is opt-in and limited to an explicit number of hops so a client
  // cannot spoof its address with its own X-Forwarded-For header.
  const trustProxyHops = parseTrustProxyHops(process.env.TRUST_PROXY_HOPS);
  if (trustProxyHops > 0) app.getHttpAdapter().getInstance().set('trust proxy', trustProxyHops);
  app.setGlobalPrefix('api');
  app.enableCors({
    origin: createCorsOriginChecker({
      extraOriginsEnv: process.env.CORS_ALLOWED_ORIGINS,
      nodeEnv: process.env.NODE_ENV,
      allowLocalhostEnv: process.env.CORS_ALLOW_LOCALHOST,
    }),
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
