import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { PrismaService } from '../src/database/prisma.service.js';
import { MailService } from '../src/mail/mail.module.js';
import { createTestApp, registerOrg } from './app.js';

let app: INestApplication;
let prisma: PrismaService;
let configured = true;
const sent: { to: string; text: string }[] = [];
const send = vi.fn(async (m: { to: string; text: string }) => void sent.push(m));
const api = () => request(app.getHttpServer());
const post = (path: string, body: object) => api().post(`/api/auth/${path}`).send(body);
const login = (email: string, password: string) => post('login', { email, password });
const NEW = 'brand-new-password';

beforeAll(async () => {
  ({ app, prisma } = await createTestApp());
  const mail = app.get(MailService);
  Object.defineProperty(mail, 'configured', { get: () => configured });
  Object.assign(mail, { send });
});
afterAll(async () => app?.close());

async function linkFor(email: string) {
  const before = sent.length;
  await post('forgot-password', { email }).expect(204);
  await vi.waitFor(() => expect(sent.length).toBe(before + 1));
  return /\/reset-password#(\S+)/.exec(sent.at(-1)!.text)![1]!;
}

describe('Password reset', () => {
  it('sets a new password once and closes every session', async () => {
    const { email } = await registerOrg(app);
    const cookie = ([] as string[]).concat((await login(email, 'correct-horse-battery').expect(200)).headers['set-cookie'] ?? [])[0]!.split(';')[0]!;
    const token = await linkFor(email.toUpperCase());
    expect(sent.at(-1)!.to).toBe(email);
    expect(JSON.stringify(await prisma.passwordReset.findMany())).not.toContain(token);

    await post('reset-password', { token, newPassword: 'short' }).expect(400);
    await post('reset-password', { token, newPassword: NEW }).expect(204);
    await login(email, 'correct-horse-battery').expect(401);
    await login(email, NEW).expect(200);
    await api().post('/api/auth/refresh').set('Cookie', cookie).expect(401);
    await post('reset-password', { token, newPassword: 'another-password' }).expect(400);
  });

  it('answers the same for an unknown email and sends nothing; one letter a minute', async () => {
    const { email } = await registerOrg(app);
    await linkFor(email);
    const n = sent.length;
    await post('forgot-password', { email }).expect(204);
    await post('forgot-password', { email: 'nobody@test.local' }).expect(204);
    await new Promise((r) => setTimeout(r, 200));
    expect(sent.length).toBe(n);
  });

  it('rejects expired and made-up links', async () => {
    const { email } = await registerOrg(app);
    const token = await linkFor(email);
    await prisma.passwordReset.updateMany({ where: { user: { email } }, data: { expiresAt: new Date(Date.now() - 1) } });
    await post('reset-password', { token, newPassword: NEW }).expect(400);
    await post('reset-password', { token: 'x'.repeat(43), newPassword: NEW }).expect(400);
  });

  it('a failed letter does not block the next request', async () => {
    const { email } = await registerOrg(app);
    send.mockRejectedValueOnce(new Error('smtp down'));
    await post('forgot-password', { email }).expect(204);
    await vi.waitFor(async () => expect(send).toHaveBeenCalled());
    await vi.waitFor(async () => expect(await prisma.passwordReset.count({ where: { user: { email } } })).toBe(0));
    await linkFor(email);
  });

  it('says so when mail is not set up', async () => {
    configured = false;
    await post('forgot-password', { email: 'a@test.local' }).expect(503);
    configured = true;
  });
});
