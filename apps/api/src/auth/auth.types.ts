import type { Role } from '../generated/prisma/enums.js';

export interface AccessTokenPayload {
  sub: string;
  org: string;
  role: Role;
  /** Platform admin acting as `sub`. */
  imp?: string;
}

/** Attached to every authenticated request by AuthGuard. */
export interface AuthContext {
  userId: string;
  organizationId: string;
  role: Role;
  /** Platform admin acting as this user, if any. */
  impersonatorId?: string;
}

export const ROLE_RANK: Record<Role, number> = { OWNER: 4, ADMIN: 3, MANAGER: 2, OPERATOR: 1 };

export const hasRole = (actual: Role, required: Role) => ROLE_RANK[actual] >= ROLE_RANK[required];
