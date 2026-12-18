import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { Auth, RequireRole } from '../auth/decorators.js';
import type { AuthContext } from '../auth/auth.types.js';
import { ZodPipe } from '../common/zod.js';
import { MarketplaceRegistry } from '../marketplaces/marketplace.registry.js';
import { ShopsService } from './shops.service.js';

const createShop = z.object({
  marketplace: z.enum(['PROM', 'ROZETKA', 'OLX']),
  name: z.string().trim().min(1).max(80),
  credentials: z.record(z.string(), z.unknown()),
  skipConnectionTest: z.boolean().optional(),
});
const updateShop = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  syncEnabled: z.boolean().optional(),
  credentials: z.record(z.string(), z.unknown()).optional(),
  presetId: z.uuid().nullable().optional(),
  autoPushStock: z.boolean().optional(),
  writeLocked: z.boolean().optional(),
  autoComplete: z.boolean().optional(),
  pushTracking: z.boolean().optional(),
  /** null = the common sender */
  postSenderId: z.uuid().nullable().optional(),
});
const syncNow = z.object({ kinds: z.array(z.enum(['ORDERS', 'CONVERSATIONS', 'LISTINGS'])).min(1).optional() }).default({});

@Controller()
export class ShopsController {
  constructor(
    private readonly shops: ShopsService,
    private readonly registry: MarketplaceRegistry,
  ) {}

  @Get('marketplaces')
  marketplaces() {
    return this.registry.describe();
  }

  @Get('shops')
  list(@Auth() auth: AuthContext) {
    return this.shops.list(auth.organizationId);
  }

  @Get('shops/:id')
  get(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.shops.get(auth.organizationId, id);
  }

  @Post('shops')
  @RequireRole('ADMIN')
  create(@Auth() auth: AuthContext, @Body(new ZodPipe(createShop)) body: z.infer<typeof createShop>) {
    return this.shops.create(auth, body);
  }

  @Patch('shops/:id')
  @RequireRole('ADMIN')
  update(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateShop)) body: z.infer<typeof updateShop>) {
    return this.shops.update(auth, id, body);
  }

  /** Deletes the shop with all its orders and chats. Owner only. */
  @Delete('shops/:id')
  @RequireRole('OWNER')
  @HttpCode(204)
  remove(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.shops.remove(auth, id);
  }

  @Post('shops/:id/test')
  @RequireRole('ADMIN')
  @HttpCode(200)
  test(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.shops.test(auth.organizationId, id);
  }

  @Post('shops/:id/sync')
  @RequireRole('MANAGER')
  @HttpCode(202)
  sync(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(syncNow)) body: z.infer<typeof syncNow>) {
    return this.shops.syncNow(auth.organizationId, id, body.kinds);
  }

  @Get('shops/:id/sync-runs')
  runs(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.shops.syncRuns(auth.organizationId, id);
  }
}
