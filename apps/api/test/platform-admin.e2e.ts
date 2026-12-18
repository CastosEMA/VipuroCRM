import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { PrismaService } from '../src/database/prisma.service.js';
import { createTestApp, registerOrg } from './app.js';

let app: INestApplication;
let prisma: PrismaService;
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
const api = () => request(app.getHttpServer());

beforeAll(async () => {
  ({ app, prisma } = await createTestApp());
});
afterAll(async () => app?.close());

async function setup() {
  const admin = await registerOrg(app, 'Platform');
  const client = await registerOrg(app, 'Client');
  const adminUser = await prisma.user.update({ where: { email: admin.email }, data: { isPlatformAdmin: true } });
  const clientUser = await prisma.user.findUniqueOrThrow({ where: { email: client.email }, include: { memberships: true } });
  const target = { userId: clientUser.id, organizationId: clientUser.memberships[0]!.organizationId };
  return { admin, client, adminUser, clientUser, target };
}

describe('Platform admin', () => {
  it('is invisible to everyone else, whatever their role', async () => {
    const { client, adminUser } = await setup();
    await api().get('/api/admin/users').expect(401);
    await api().get('/api/admin/users').set(auth(client.token)).expect(403);
    await api().post('/api/auth/impersonate').set(auth(client.token)).send({ userId: adminUser.id }).expect(403);
    expect((await api().get('/api/auth/me').set(auth(client.token)).expect(200)).body).toMatchObject({ isPlatformAdmin: false, impersonatedBy: null });
  });

  it('lists users of every organization without secrets', async () => {
    const { admin, client, clientUser } = await setup();
    const res = await api().get('/api/admin/users').query({ q: client.email }).set(auth(admin.token)).expect(200);
    expect(res.body).toMatchObject({ total: 1, items: [{ id: clientUser.id, email: client.email, memberships: [{ role: 'OWNER' }] }] });
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|credentials|tokenHash/);
  });

  it('enters as a user, stays marked through refresh, is logged, and comes back', async () => {
    const { admin, client, adminUser, clientUser, target } = await setup();
    const browser = request.agent(app.getHttpServer());
    const into = await browser.post('/api/auth/impersonate').set(auth(admin.token)).send(target).expect(200);
    const me = await api().get('/api/auth/me').set(auth(into.body.accessToken)).expect(200);
    expect(me.body).toMatchObject({ user: { id: clientUser.id }, isPlatformAdmin: false, impersonatedBy: { id: adminUser.id } });

    const cookie = (into.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
    const next = await api().post('/api/auth/refresh').set('Cookie', cookie).expect(200);
    const h = auth(next.body.accessToken);
    expect((await api().get('/api/auth/me').set(h).expect(200)).body.impersonatedBy.id).toBe(adminUser.id);
    // The day-long limit does not slide forward with refreshes.
    const sessions = await prisma.session.findMany({ where: { impersonatorId: adminUser.id } });
    expect(new Set(sessions.map((s) => s.expiresAt.getTime())).size).toBe(1);

    // Someone else's password and sessions stay theirs; the admin panel is not reachable from inside.
    await api().post('/api/auth/logout-all').set(h).expect(403);
    await api().post('/api/auth/change-password').set(h).send({ currentPassword: 'correct-horse-battery', newPassword: 'another-horse-battery' }).expect(403);
    await api().get('/api/admin/users').set(h).expect(403);

    await api().patch('/api/organization').set(h).send({ name: 'Renamed' });
    const log = (await api().get('/api/audit-log').set(auth(client.token)).expect(200)).body.items as { action: string; userId: string; data: { support?: boolean } }[];
    expect(log.find((e) => e.action === 'support.signed_in')).toMatchObject({ userId: adminUser.id, data: { support: true } });
    expect(log.find((e) => e.action === 'organization.renamed')?.data.support).toBe(true);

    const back = await api().post('/api/auth/stop-impersonation').set(h).expect(200);
    expect((await api().get('/api/auth/me').set(auth(back.body.accessToken)).expect(200)).body).toMatchObject({ user: { id: adminUser.id }, isPlatformAdmin: true, impersonatedBy: null });
    await api().get('/api/auth/me').set(auth(client.token)).expect(200); // the client was never signed out
    await api().post('/api/auth/stop-impersonation').set(auth(client.token)).expect(403);
  });

  it('does not mark the chats it looks at as read', async () => {
    const { admin, client, target } = await setup();
    const { organizationId } = target;
    const shop = await prisma.shop.create({ data: { organizationId, marketplace: 'PROM', name: 'S', credentialsEncrypted: 'x' } });
    const chat = await prisma.conversation.create({ data: { organizationId, shopId: shop.id, externalId: 'r', title: 'Покупець', unreadCount: 2 } });
    const unread = async () => (await prisma.conversation.findUniqueOrThrow({ where: { id: chat.id } })).unreadCount;
    const into = await api().post('/api/auth/impersonate').set(auth(admin.token)).send(target).expect(200);
    await api().post(`/api/conversations/${chat.id}/read`).set(auth(into.body.accessToken)).expect(204);
    expect(await unread()).toBe(2);
    await api().post(`/api/conversations/${chat.id}/read`).set(auth(client.token)).expect(204);
    expect(await unread()).toBe(0);
  });

  it('cannot enter as another platform admin, and loses access at once when the right is taken away', async () => {
    const { admin, adminUser, target } = await setup();
    const other = await setup();
    await api().post('/api/auth/impersonate').set(auth(admin.token)).send({ userId: other.adminUser.id, organizationId: other.target.organizationId }).expect(403);

    const into = await api().post('/api/auth/impersonate').set(auth(admin.token)).send(target).expect(200);
    const cookie = (into.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
    await prisma.user.update({ where: { id: adminUser.id }, data: { isPlatformAdmin: false } });
    await api().get('/api/auth/me').set(auth(into.body.accessToken)).expect(401);
    await api().post('/api/auth/refresh').set('Cookie', cookie).expect(401);
    await api().get('/api/admin/users').set(auth(admin.token)).expect(403);
  });
});
