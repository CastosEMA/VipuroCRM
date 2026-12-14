import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/bootstrap.js';
import { validateEnv } from '../src/config/env.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { PromAdapter } from '../src/marketplaces/prom/prom.adapter.js';
import { RozetkaAdapter } from '../src/marketplaces/rozetka/rozetka.adapter.js';
import { NovaPoshtaApi } from '../src/nova-poshta/nova-poshta.api.js';
import { FakeNovaPoshtaApi } from './fake-nova-poshta.js';
import { FakePromAdapter, FakeRozetkaAdapter } from './fake-prom.js';

export async function createTestApp() {
  const env = validateEnv({
    NODE_ENV: 'test',
    DATABASE_URL: process.env.DATABASE_URL,
    JWT_ACCESS_SECRET: randomBytes(32).toString('hex'),
    CREDENTIALS_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    QUEUE_DRIVER: 'inline',
    SYNC_WORKERS_ENABLED: 'false',
  });
  const fake = new FakePromAdapter();
  const rozetka = new FakeRozetkaAdapter();
  const np = new FakeNovaPoshtaApi();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] })
    .overrideProvider(PromAdapter)
    .useValue(fake)
    .overrideProvider(RozetkaAdapter)
    .useValue(rozetka)
    .overrideProvider(NovaPoshtaApi)
    .useValue(np)
    .compile();
  const app = moduleRef.createNestApplication({ logger: false });
  configureApp(app, env);
  await app.init();
  return { app, prisma: app.get(PrismaService), fake, rozetka, np, http: () => request(app.getHttpServer()) };
}

let seq = 0;
export async function registerOrg(app: INestApplication, name = 'Org') {
  seq++;
  const email = `owner${seq}-${Date.now()}@test.local`;
  const res = await request(app.getHttpServer())
    .post('/api/auth/register')
    .send({ organizationName: `${name} ${seq}`, name: 'Owner', email, password: 'correct-horse-battery' })
    .expect(201);
  return { token: res.body.accessToken as string, email };
}
