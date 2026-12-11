import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { Auth, RequireRole } from '../auth/decorators.js';
import type { AuthContext } from '../auth/auth.types.js';
import { pageQuery } from '../common/pagination.js';
import { ZodPipe } from '../common/zod.js';
import { AuditService } from './audit.service.js';

const auditQuery = pageQuery.extend({ entityType: z.string().optional(), entityId: z.string().optional() });

@Controller('audit-log')
@RequireRole('ADMIN')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  list(@Auth() auth: AuthContext, @Query(new ZodPipe(auditQuery)) q: z.infer<typeof auditQuery>) {
    return this.audit.list(auth.organizationId, q);
  }
}
