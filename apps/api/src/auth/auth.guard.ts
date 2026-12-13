import { type CanActivate, type ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { PrismaService } from '../database/prisma.service.js';
import type { Role } from '../generated/prisma/enums.js';
import { type AccessTokenPayload, type AuthContext, hasRole } from './auth.types.js';
import { IS_PUBLIC, MIN_ROLE, NO_IMPERSONATION, PLATFORM_ADMIN } from './decorators.js';

/**
 * Global guard: verifies the access token, then re-reads the membership so a
 * removed member or a changed role takes effect immediately (not at token expiry).
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = ctx.switchToHttp().getRequest<Request & { auth?: AuthContext }>();
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException();

    let payload: AccessTokenPayload;
    try {
      payload = await this.jwt.verifyAsync<AccessTokenPayload>(header.slice(7));
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }

    const membership = await this.prisma.membership.findUnique({
      where: { userId_organizationId: { userId: payload.sub, organizationId: payload.org } },
      select: { role: true, user: { select: { isActive: true, isPlatformAdmin: true } } },
    });
    if (!membership || !membership.user.isActive) throw new UnauthorizedException('Membership revoked');
    if (payload.imp && !(await isActivePlatformAdmin(this.prisma, payload.imp))) throw new UnauthorizedException('Admin access revoked');

    req.auth = { userId: payload.sub, organizationId: payload.org, role: membership.role, impersonatorId: payload.imp };

    const flag = (key: string) => this.reflector.getAllAndOverride<boolean>(key, targets);
    if (flag(PLATFORM_ADMIN) && (payload.imp || !membership.user.isPlatformAdmin)) throw new ForbiddenException('Insufficient role');
    if (payload.imp && flag(NO_IMPERSONATION)) throw new ForbiddenException('Це може зробити лише сам користувач');

    const minRole = this.reflector.getAllAndOverride<Role | undefined>(MIN_ROLE, targets);
    if (minRole && !hasRole(membership.role, minRole)) throw new ForbiddenException('Insufficient role');
    return true;
  }
}

export async function isActivePlatformAdmin(prisma: PrismaService, userId: string) {
  return (await prisma.user.count({ where: { id: userId, isActive: true, isPlatformAdmin: true } })) > 0;
}
