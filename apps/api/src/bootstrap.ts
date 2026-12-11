import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import type { Env } from './config/env.js';

/** Shared HTTP setup for main.ts and e2e tests. */
export function configureApp(app: INestApplication, env: Env) {
  app.setGlobalPrefix('api');
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({ origin: env.WEB_ORIGIN.split(',').map((s) => s.trim()), credentials: true });
  app.enableShutdownHooks();
  const http = app.getHttpAdapter().getInstance() as { set?: (k: string, v: unknown) => void };
  http.set?.('trust proxy', 1);
  return app;
}
