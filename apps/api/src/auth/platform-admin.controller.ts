import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { ZodPipe } from '../common/zod.js';
import { PlatformAdminOnly } from './decorators.js';
import { adminUsersQuery, PlatformAdminService } from './platform-admin.service.js';

@Controller('admin')
@PlatformAdminOnly()
export class PlatformAdminController {
  constructor(private readonly admin: PlatformAdminService) {}

  @Get('users')
  users(@Query(new ZodPipe(adminUsersQuery)) q: z.infer<typeof adminUsersQuery>) {
    return this.admin.users(q);
  }
}
