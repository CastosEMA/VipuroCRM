import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { PrismaService } from '../src/database/prisma.service.js';
import { createTestApp } from './app.js';

let app: INestApplication;
let prisma: PrismaService;
const api = () => request(app.getHttpServer());

beforeAll(async () => {
  ({ app, prisma } = await createTestApp());
});
afterAll(async () => app?.close());

const cookieOf = (res: request.Response) => {
  const raw = ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('vipuro_rt='));
  return raw?.split(';')[0];
};

async function signup() {
  const email = `a${Date.now()}${Math.random().toString(36).slice(2, 6)}@test.local`;
  const res = await api().post('/api/auth/register').send({ organizationName: 'Auth Org', name: 'A', email, password: 'correct-horse-battery' }).expect(201);
  return { email, cookie: cookieOf(res)! };
}

describe('Refresh token rotation', () => {
  it('rotates on each refresh', async () => {
    const { cookie } = await signup();
    const r1 = await api().post('/api/auth/refresh').set('Cookie', cookie).expect(200);
    const c2 = cookieOf(r1)!;
    expect(c2).not.toBe(cookie);
    await api().post('/api/auth/refresh').set('Cookie', c2).expect(200);
  });

  it('tolerates a lost refresh response (old token re-sent before the new one was used)', async () => {
    const { cookie } = await signup();
    await api().post('/api/auth/refresh').set('Cookie', cookie).expect(200); // response "lost"
    const retry = await api().post('/api/auth/refresh').set('Cookie', cookie).expect(200);
    await api().post('/api/auth/refresh').set('Cookie', cookieOf(retry)!).expect(200);
  });

  it('revokes the whole family when a rotated token is reused after the new one was used', async () => {
    const { cookie } = await signup();
    const r1 = await api().post('/api/auth/refresh').set('Cookie', cookie).expect(200);
    const r2 = await api().post('/api/auth/refresh').set('Cookie', cookieOf(r1)!).expect(200);
    await api().post('/api/auth/refresh').set('Cookie', cookie).expect(401); // attacker replays the first token
    await api().post('/api/auth/refresh').set('Cookie', cookieOf(r2)!).expect(401); // legit session is killed too
  });

  it('revokes the family when the grace window has passed', async () => {
    const { cookie } = await signup();
    await api().post('/api/auth/refresh').set('Cookie', cookie).expect(200);
    await prisma.session.updateMany({ where: { revokedAt: { not: null } }, data: { revokedAt: new Date(Date.now() - 120_000) } });
    await api().post('/api/auth/refresh').set('Cookie', cookie).expect(401);
  });

  it('logout invalidates the refresh token', async () => {
    const { cookie } = await signup();
    await api().post('/api/auth/logout').set('Cookie', cookie).expect(204);
    await api().post('/api/auth/refresh').set('Cookie', cookie).expect(401);
  });

  it('does not reveal whether an email exists', async () => {
    const { email } = await signup();
    const a = await api().post('/api/auth/login').send({ email, password: 'wrong-password' }).expect(401);
    const b = await api().post('/api/auth/login').send({ email: 'nobody@test.local', password: 'wrong-password' }).expect(401);
    expect(a.body.message).toBe(b.body.message);
  });
});
