import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { Auth, RequireRole } from '../auth/decorators.js';
import type { AuthContext } from '../auth/auth.types.js';
import { ZodPipe } from '../common/zod.js';
import { OrganizationsService } from './organizations.service.js';

const role = z.enum(['OWNER', 'ADMIN', 'MANAGER', 'OPERATOR']);
const addMember = z.object({
  email: z.email().transform((v) => v.trim().toLowerCase()),
  name: z.string().trim().min(1).max(120),
  role,
});
const renameOrg = z.object({ name: z.string().trim().min(2).max(120) });
const sharing = z.object({ shareMatches: z.boolean() });

@Controller('organization')
export class OrganizationsController {
  constructor(private readonly orgs: OrganizationsService) {}

  @Get()
  get(@Auth() auth: AuthContext) {
    return this.orgs.get(auth.organizationId);
  }

  @Patch()
  @RequireRole('OWNER')
  rename(@Auth() auth: AuthContext, @Body(new ZodPipe(renameOrg)) body: z.infer<typeof renameOrg>) {
    return this.orgs.rename(auth, body.name);
  }

  @Patch('match-sharing')
  @RequireRole('OWNER')
  setSharing(@Auth() auth: AuthContext, @Body(new ZodPipe(sharing)) body: z.infer<typeof sharing>) {
    // Consent to share data belongs to the owner, not to our support.
    if (auth.impersonatorId) throw new ForbiddenException('Це може змінити лише сам власник');
    return this.orgs.setSharing(auth, body.shareMatches);
  }

  @Get('members')
  members(@Auth() auth: AuthContext) {
    return this.orgs.listMembers(auth.organizationId);
  }

  @Post('members')
  @RequireRole('ADMIN')
  add(@Auth() auth: AuthContext, @Body(new ZodPipe(addMember)) body: z.infer<typeof addMember>) {
    return this.orgs.addMember(auth, body);
  }

  @Patch('members/:id')
  @RequireRole('ADMIN')
  changeRole(
    @Auth() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(z.object({ role }))) body: { role: z.infer<typeof role> },
  ) {
    return this.orgs.changeRole(auth, id, body.role);
  }

  @Delete('members/:id')
  @HttpCode(204)
  remove(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    // Anyone may leave; removing someone else requires ADMIN (enforced in the service).
    return this.orgs.removeMember(auth, id);
  }
}
