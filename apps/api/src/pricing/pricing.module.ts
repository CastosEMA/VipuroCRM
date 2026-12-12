import { Body, Controller, Delete, Get, Global, HttpCode, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types.js';
import { Auth, RequireRole } from '../auth/decorators.js';
import { ZodPipe } from '../common/zod.js';
import { PricingService } from './pricing.service.js';

const amount = z.number().int().min(-100_000_000).max(100_000_000);
const presetFields = z.object({
  name: z.string().trim().min(1).max(80),
  mode: z.enum(['MARKUP', 'MARGIN']),
  percentBp: z.number().int().min(-9_000).max(100_000),
  fixedAmount: amount,
  coverCommission: z.boolean(),
  commissionBp: z.number().int().min(0).max(9_000).nullable(),
  rounding: z.enum(['UNIT', 'TEN', 'NINE']),
  stockBuffer: z.number().int().min(0).max(100_000),
  maxQuantity: z.number().int().min(0).max(1_000_000).nullable(),
});
const createPreset = presetFields.partial().required({ name: true });
const updatePreset = presetFields.partial();
const planQuery = z.object({ shopId: z.uuid().optional(), productId: z.uuid().optional() });
const applyBody = z.object({
  items: z
    .array(z.object({ listingId: z.uuid(), price: z.number().int().min(1).max(1_000_000_000).optional(), quantity: z.number().int().min(0).max(1_000_000).optional() }))
    .min(1)
    .max(500),
});

@Controller('pricing')
export class PricingController {
  constructor(private readonly pricing: PricingService) {}

  /** What every linked listing costs now and would cost by its preset. Sends nothing. */
  @Get('plan')
  plan(@Auth() auth: AuthContext, @Query(new ZodPipe(planQuery)) q: z.infer<typeof planQuery>) {
    return this.pricing.plan(auth.organizationId, q);
  }

  /** Changes live prices and stock on the marketplaces. */
  @Post('apply')
  @RequireRole('MANAGER')
  @HttpCode(200)
  apply(@Auth() auth: AuthContext, @Body(new ZodPipe(applyBody)) body: z.infer<typeof applyBody>) {
    return this.pricing.apply(auth, body.items);
  }

  @Get('presets')
  presets(@Auth() auth: AuthContext) {
    return this.pricing.presets(auth.organizationId);
  }

  @Post('presets')
  @RequireRole('MANAGER')
  create(@Auth() auth: AuthContext, @Body(new ZodPipe(createPreset)) body: z.infer<typeof createPreset>) {
    return this.pricing.createPreset(auth, body);
  }

  @Patch('presets/:id')
  @RequireRole('MANAGER')
  update(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updatePreset)) body: z.infer<typeof updatePreset>) {
    return this.pricing.updatePreset(auth, id, body);
  }

  @Delete('presets/:id')
  @RequireRole('MANAGER')
  @HttpCode(204)
  remove(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.pricing.deletePreset(auth, id);
  }
}

@Global()
@Module({ controllers: [PricingController], providers: [PricingService], exports: [PricingService] })
export class PricingModule {}
