import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { AuditService } from '../audit/audit.service.js';
import { AuthService } from '../auth/auth.service.js';
import { type AuthContext, hasRole } from '../auth/auth.types.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Role } from '../generated/prisma/enums.js';

@Injectable()
export class OrganizationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  get(organizationId: string) {
    return this.prisma.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { id: true, name: true, slug: true, plan: true, createdAt: true, shareMatches: true },
    });
  }

  async setSharing(auth: AuthContext, shareMatches: boolean) {
    await this.prisma.organization.update({ where: { id: auth.organizationId }, data: { shareMatches } });
    await this.audit.record(auth, { action: 'organization.match_sharing', entityType: 'Organization', entityId: auth.organizationId, data: { shareMatches } });
    return { shareMatches };
  }

  async rename(auth: AuthContext, name: string) {
    const org = await this.prisma.organization.update({ where: { id: auth.organizationId }, data: { name } });
    await this.audit.record(auth, { action: 'organization.renamed', entityType: 'Organization', entityId: org.id, data: { name } });
    return org;
  }

  listMembers(organizationId: string) {
    return this.prisma.membership.findMany({
      where: { organizationId },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        role: true,
        createdAt: true,
        user: { select: { id: true, email: true, name: true, isActive: true, lastLoginAt: true } },
      },
    });
  }

  /**
   * Adds a member. If the email has no account yet, one is created with a
   * one-time temporary password that is returned once to the inviter.
   * (Email delivery of invites is a later phase.)
   */
  async addMember(auth: AuthContext, input: { email: string; name: string; role: Role }) {
    this.assertCanGrant(auth.role, input.role);
    let user = await this.prisma.user.findUnique({ where: { email: input.email } });
    let temporaryPassword: string | undefined;
    if (!user) {
      temporaryPassword = randomBytes(9).toString('base64url');
      user = await this.prisma.user.create({
        data: { email: input.email, name: input.name, passwordHash: await AuthService.hashPassword(temporaryPassword) },
      });
    }
    const exists = await this.prisma.membership.findUnique({
      where: { userId_organizationId: { userId: user.id, organizationId: auth.organizationId } },
    });
    if (exists) throw new ConflictException('User is already a member');
    const membership = await this.prisma.membership.create({
      data: { userId: user.id, organizationId: auth.organizationId, role: input.role },
    });
    await this.audit.record(auth, { action: 'member.added', entityType: 'Membership', entityId: membership.id, data: { email: input.email, role: input.role } });
    return { membershipId: membership.id, userId: user.id, temporaryPassword };
  }

  async changeRole(auth: AuthContext, membershipId: string, role: Role) {
    const target = await this.findMember(auth.organizationId, membershipId);
    this.assertCanManage(auth, target.role, target.userId);
    this.assertCanGrant(auth.role, role);
    if (target.role === 'OWNER' && role !== 'OWNER') await this.assertNotLastOwner(auth.organizationId);
    const updated = await this.prisma.membership.update({ where: { id: membershipId }, data: { role } });
    await this.audit.record(auth, { action: 'member.role_changed', entityType: 'Membership', entityId: membershipId, data: { from: target.role, to: role } });
    return updated;
  }

  async removeMember(auth: AuthContext, membershipId: string) {
    const target = await this.findMember(auth.organizationId, membershipId);
    if (target.userId !== auth.userId) {
      if (!hasRole(auth.role, 'ADMIN')) throw new ForbiddenException('Only admins can remove other members');
      this.assertCanManage(auth, target.role, target.userId);
    }
    if (target.role === 'OWNER') await this.assertNotLastOwner(auth.organizationId);
    await this.prisma.$transaction([
      this.prisma.membership.delete({ where: { id: membershipId } }),
      this.prisma.session.updateMany({
        where: { userId: target.userId, organizationId: auth.organizationId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
    await this.audit.record(auth, { action: 'member.removed', entityType: 'Membership', entityId: membershipId });
  }

  private async findMember(organizationId: string, id: string) {
    const m = await this.prisma.membership.findFirst({ where: { id, organizationId } });
    if (!m) throw new NotFoundException('Member not found');
    return m;
  }

  private assertCanGrant(actor: Role, role: Role) {
    if (role === 'OWNER' && actor !== 'OWNER') throw new ForbiddenException('Only an owner can grant OWNER');
    if (!hasRole(actor, role)) throw new ForbiddenException('Cannot grant a role above your own');
  }

  private assertCanManage(auth: AuthContext, targetRole: Role, targetUserId: string) {
    if (targetUserId === auth.userId) throw new BadRequestException('Use another admin to change your own role');
    if (targetRole === 'OWNER' && auth.role !== 'OWNER') throw new ForbiddenException('Only an owner can manage owners');
  }

  private async assertNotLastOwner(organizationId: string) {
    const owners = await this.prisma.membership.count({ where: { organizationId, role: 'OWNER' } });
    if (owners <= 1) throw new BadRequestException('Organization must keep at least one owner');
  }
}
