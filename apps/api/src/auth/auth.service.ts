import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import argon2 from 'argon2';
import { randomUUID } from 'node:crypto';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { CryptoService } from '../crypto/crypto.service.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Role } from '../generated/prisma/enums.js';
import { isActivePlatformAdmin } from './auth.guard.js';
import type { AccessTokenPayload, AuthContext } from './auth.types.js';
import type { LoginInput, Preferences, RegisterInput } from './auth.schemas.js';

/** Window in which re-presenting a just-rotated refresh token is treated as a lost response, not theft. */
const REUSE_GRACE_MS = 30_000;

/** A platform admin's visit to someone's account ends by itself, however often the page refreshes. */
const IMPERSONATION_MS = 12 * 3_600_000;

interface Impersonation {
  adminId: string;
  expiresAt: Date;
}

export interface ClientMeta {
  ip?: string;
  userAgent?: string;
}

export interface IssuedTokens {
  accessToken: string;
  accessTokenExpiresIn: number;
  refreshToken: string;
  refreshExpiresAt: Date;
}


@Injectable()
export class AuthService {
  /** Verified against for unknown emails, so timing doesn't reveal which emails exist. */
  private readonly dummyHash = argon2.hash('timing-equalizer', { type: argon2.argon2id });

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  static hashPassword(password: string) {
    return argon2.hash(password, { type: argon2.argon2id });
  }

  async register(input: RegisterInput, meta: ClientMeta): Promise<IssuedTokens> {
    const exists = await this.prisma.user.findUnique({ where: { email: input.email }, select: { id: true } });
    if (exists) throw new ConflictException('Цей email уже зареєстровано. Увійдіть або відновіть пароль.');

    const passwordHash = await AuthService.hashPassword(input.password);
    const slug = await this.uniqueSlug(input.organizationName);

    const { user, org } = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({ data: { email: input.email, name: input.name, passwordHash } });
      const org = await tx.organization.create({ data: { name: input.organizationName, slug } });
      await tx.membership.create({ data: { userId: user.id, organizationId: org.id, role: 'OWNER' } });
      await tx.auditLog.create({
        data: { organizationId: org.id, userId: user.id, action: 'organization.created', entityType: 'Organization', entityId: org.id, ip: meta.ip },
      });
      return { user, org };
    });

    return this.startSession(user.id, org.id, 'OWNER', meta);
  }

  async login(input: LoginInput, meta: ClientMeta): Promise<IssuedTokens> {
    const user = await this.prisma.user.findUnique({
      where: { email: input.email },
      include: { memberships: { orderBy: { createdAt: 'asc' } } },
    });
    const valid = await argon2.verify(user?.passwordHash ?? (await this.dummyHash), input.password).catch(() => false);
    if (!user || !valid) throw new UnauthorizedException('Неправильний email або пароль');
    if (!user.isActive) throw new ForbiddenException('Акаунт вимкнено');

    const membership = input.organizationId
      ? user.memberships.find((m) => m.organizationId === input.organizationId)
      : user.memberships[0];
    if (!membership) throw new ForbiddenException('No access to this organization');

    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    return this.startSession(user.id, membership.organizationId, membership.role, meta);
  }

  /**
   * Refresh-token rotation with reuse detection: presenting an already-rotated
   * token means it leaked, so the whole session family is revoked.
   */
  async refresh(refreshToken: string, meta: ClientMeta): Promise<IssuedTokens> {
    const hash = CryptoService.sha256(refreshToken);
    const session = await this.prisma.session.findUnique({ where: { tokenHash: hash } });
    if (!session) throw new UnauthorizedException('Invalid refresh token');

    let previousId: string | null = session.id;
    if (session.revokedAt) {
      // Benign race: the client never received the rotated token (tab reload or
      // dropped connection mid-refresh). Allowed only shortly after rotation and
      // only if the successor was never used; otherwise treat it as token theft.
      const successor = session.replacedBy ? await this.prisma.session.findUnique({ where: { id: session.replacedBy } }) : null;
      const lostResponse =
        successor && !successor.revokedAt && Date.now() - session.revokedAt.getTime() < REUSE_GRACE_MS;
      if (!lostResponse) {
        await this.prisma.session.updateMany({
          where: { familyId: session.familyId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        throw new UnauthorizedException('Refresh token reuse detected; please sign in again');
      }
      previousId = successor.id;
    }
    if (session.expiresAt < new Date()) throw new UnauthorizedException('Session expired');

    const membership = session.organizationId
      ? await this.prisma.membership.findUnique({
          where: { userId_organizationId: { userId: session.userId, organizationId: session.organizationId } },
          include: { user: { select: { isActive: true } } },
        })
      : null;
    const adminGone = session.impersonatorId && !(await isActivePlatformAdmin(this.prisma, session.impersonatorId));
    if (!membership || !membership.user.isActive || adminGone) {
      await this.prisma.session.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
      throw new UnauthorizedException('Access revoked');
    }

    const imp = session.impersonatorId ? { adminId: session.impersonatorId, expiresAt: session.expiresAt } : undefined;
    return this.rotate(previousId, session.familyId, session.userId, membership.organizationId, membership.role, meta, imp);
  }

  async switchOrganization({ userId, impersonatorId }: AuthContext, organizationId: string, refreshToken: string | undefined, meta: ClientMeta) {
    const membership = await this.prisma.membership.findUnique({
      where: { userId_organizationId: { userId, organizationId } },
    });
    if (!membership) throw new ForbiddenException('No access to this organization');
    if (refreshToken) await this.logout(refreshToken);
    if (impersonatorId) return this.enterAs(impersonatorId, userId, organizationId, membership.role, meta);
    return this.startSession(userId, organizationId, membership.role, meta);
  }

  /** Signs a platform admin in as another user, without touching that user's password or sessions. */
  async impersonate(adminId: string, input: { userId: string; organizationId?: string }, refreshToken: string | undefined, meta: ClientMeta) {
    const user = await this.prisma.user.findUnique({ where: { id: input.userId }, include: { memberships: { orderBy: { createdAt: 'asc' } } } });
    if (!user) throw new NotFoundException('Користувача не знайдено');
    if (user.isPlatformAdmin) throw new ForbiddenException('Увійти від імені адміністратора не можна');
    if (!user.isActive) throw new ForbiddenException('Акаунт вимкнено');
    const membership = input.organizationId ? user.memberships.find((m) => m.organizationId === input.organizationId) : user.memberships[0];
    if (!membership) throw new ForbiddenException('У користувача немає доступу до цієї організації');
    const tokens = await this.enterAs(adminId, user.id, membership.organizationId, membership.role, meta);
    if (refreshToken) await this.logout(refreshToken);
    return tokens;
  }

  async stopImpersonation(auth: AuthContext, refreshToken: string | undefined, meta: ClientMeta) {
    if (!auth.impersonatorId) throw new ForbiddenException('Ви у своєму акаунті');
    const own = await this.prisma.membership.findFirst({ where: { userId: auth.impersonatorId }, orderBy: { createdAt: 'asc' } });
    if (!own) throw new ForbiddenException('No access to this organization');
    if (refreshToken) await this.logout(refreshToken);
    return this.startSession(own.userId, own.organizationId, own.role, meta);
  }

  /** Every entry into an organization is written to that organization's own audit log. */
  private async enterAs(adminId: string, userId: string, organizationId: string, role: Role, meta: ClientMeta) {
    await this.prisma.auditLog.create({
      data: { organizationId, userId: adminId, action: 'support.signed_in', entityType: 'User', entityId: userId, data: { support: true }, ip: meta.ip },
    });
    return this.rotate(null, randomUUID(), userId, organizationId, role, meta, { adminId, expiresAt: new Date(Date.now() + IMPERSONATION_MS) });
  }

  async logout(refreshToken: string) {
    await this.prisma.session.updateMany({
      where: { tokenHash: CryptoService.sha256(refreshToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async logoutAll(userId: string) {
    await this.prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  async changePassword(userId: string, currentPassword: string, newPassword: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await argon2.verify(user.passwordHash, currentPassword))) throw new UnauthorizedException('Неправильний поточний пароль');
    await this.prisma.user.update({ where: { id: userId }, data: { passwordHash: await AuthService.hashPassword(newPassword) } });
    await this.logoutAll(userId);
  }

  async me({ userId, organizationId, impersonatorId }: AuthContext) {
    const admin = impersonatorId ? await this.prisma.user.findUnique({ where: { id: impersonatorId }, select: { id: true, name: true } }) : null;
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        name: true,
        isPlatformAdmin: true,
        memberships: { select: { role: true, splitChart: true, showReturns: true, organization: { select: { id: true, name: true, slug: true, plan: true } } } },
      },
    });
    const current = user.memberships.find((m) => m.organization.id === organizationId);
    return {
      user: { id: user.id, email: user.email, name: user.name },
      organization: current?.organization ?? null,
      role: current?.role ?? null,
      splitChart: current?.splitChart ?? true,
      showReturns: current?.showReturns ?? true,
      organizations: user.memberships.map((m) => ({ ...m.organization, role: m.role })),
      isPlatformAdmin: user.isPlatformAdmin && !admin,
      impersonatedBy: admin,
    };
  }

  async setPreferences({ userId, organizationId }: AuthContext, prefs: Preferences) {
    return this.prisma.membership.update({ where: { userId_organizationId: { userId, organizationId } }, data: prefs, select: { splitChart: true, showReturns: true } });
  }

  private async startSession(userId: string, organizationId: string, role: Role, meta: ClientMeta) {
    return this.rotate(null, randomUUID(), userId, organizationId, role, meta);
  }

  private async rotate(
    previousId: string | null,
    familyId: string,
    userId: string,
    organizationId: string,
    role: Role,
    meta: ClientMeta,
    imp?: Impersonation,
  ): Promise<IssuedTokens> {
    const { token, hash } = CryptoService.randomToken();
    const refreshExpiresAt = imp?.expiresAt ?? new Date(Date.now() + this.env.REFRESH_TTL_DAYS * 86_400_000);

    await this.prisma.$transaction(async (tx) => {
      const created = await tx.session.create({
        data: { userId, organizationId, familyId, tokenHash: hash, expiresAt: refreshExpiresAt, impersonatorId: imp?.adminId, ip: meta.ip, userAgent: meta.userAgent?.slice(0, 300) },
      });
      if (previousId) {
        // Conditional update: if two refreshes race, only one wins.
        const res = await tx.session.updateMany({
          where: { id: previousId, revokedAt: null },
          data: { revokedAt: new Date(), replacedBy: created.id },
        });
        if (res.count === 0) throw new UnauthorizedException('Refresh token already used');
      }
    });

    const payload: AccessTokenPayload = { sub: userId, org: organizationId, role, ...(imp && { imp: imp.adminId }) };
    const accessToken = await this.jwt.signAsync(payload, { expiresIn: this.env.JWT_ACCESS_TTL_SECONDS });
    return { accessToken, accessTokenExpiresIn: this.env.JWT_ACCESS_TTL_SECONDS, refreshToken: token, refreshExpiresAt };
  }

  private async uniqueSlug(name: string) {
    const base =
      name
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40) || 'org';
    for (let i = 0; i < 20; i++) {
      const slug = i === 0 ? base : `${base}-${Math.random().toString(36).slice(2, 7)}`;
      const taken = await this.prisma.organization.findUnique({ where: { slug }, select: { id: true } });
      if (!taken) return slug;
    }
    return `${base}-${randomUUID().slice(0, 8)}`;
  }
}
