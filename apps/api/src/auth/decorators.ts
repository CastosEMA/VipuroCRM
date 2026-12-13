import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Role } from '../generated/prisma/enums.js';
import type { AuthContext } from './auth.types.js';

export const IS_PUBLIC = 'auth:public';
export const MIN_ROLE = 'auth:minRole';

/** Route is reachable without an access token. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Only the people who run the service, and only as themselves. */
export const PLATFORM_ADMIN = 'auth:platformAdmin';
export const PlatformAdminOnly = () => SetMetadata(PLATFORM_ADMIN, true);

/** Not available to a platform admin signed in as someone else. */
export const NO_IMPERSONATION = 'auth:noImpersonation';
export const NoImpersonation = () => SetMetadata(NO_IMPERSONATION, true);

/** Minimum role in the current organization (hierarchical). */
export const RequireRole = (role: Role) => SetMetadata(MIN_ROLE, role);

export const Auth = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthContext => {
  const req = ctx.switchToHttp().getRequest<{ auth?: AuthContext }>();
  if (!req.auth) throw new Error('Auth context missing: route is not protected by AuthGuard');
  return req.auth;
});
