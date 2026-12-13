import { Injectable } from '@nestjs/common';
import { PrismaService, type Tx } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { AuthContext } from '../auth/auth.types.js';
import { type PageQuery, toSkipTake } from '../common/pagination.js';

export interface AuditEntry {
  action: string;
  entityType: string;
  entityId?: string;
  data?: Prisma.InputJsonValue;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  record(auth: Pick<AuthContext, 'organizationId' | 'userId' | 'impersonatorId'>, entry: AuditEntry, tx?: Tx) {
    // The owner must be able to tell their own actions from ours.
    const data = auth.impersonatorId ? { ...(entry.data as Prisma.InputJsonObject | undefined), support: true } : (entry.data ?? {});
    return (tx ?? this.prisma).auditLog.create({
      data: { organizationId: auth.organizationId, userId: auth.userId, ...entry, data },
    });
  }

  async list(organizationId: string, q: PageQuery & { entityType?: string; entityId?: string }) {
    const where = { organizationId, entityType: q.entityType, entityId: q.entityId };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, ...toSkipTake(q) }),
      this.prisma.auditLog.count({ where }),
    ]);
    return { items, total, page: q.page, pageSize: q.pageSize };
  }
}
