import { Body, Controller, Delete, Get, Header, HttpCode, Module, Param, ParseUUIDPipe, Patch, Post, Put, Query, StreamableFile } from '@nestjs/common';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types.js';
import { Auth, RequireRole } from '../auth/decorators.js';
import { normalizePhone } from '../common/phone.js';
import { ZodPipe } from '../common/zod.js';
import { OrdersModule } from '../orders/orders.module.js';
import { NovaPoshtaApi } from './nova-poshta.api.js';
import { ParcelTracker } from './parcel-tracker.js';
import { PostSendersService } from './post-senders.service.js';
import { WaybillsService } from './waybills.service.js';

const ref = z.string().regex(/^[0-9a-f-]{36}$/i, 'Виберіть зі списку');
const size = z.number().int().min(1).max(300);
const weightGrams = z.number().int().min(100).max(30_000);
const contents = z.string().trim().min(3).max(100);

const apiKey = z.string().trim().regex(/^[0-9a-f]{32}$/i, 'Ключ Нової Пошти має 32 символи');
const title = z.string().trim().min(1).max(60);
const keyBody = z.object({ apiKey });
const createBody = z
  .object({ apiKey: apiKey.optional(), keyOf: z.uuid().optional(), shopId: z.uuid().optional(), name: title.optional() })
  .refine((v) => [v.apiKey, v.keyOf, v.shopId].filter(Boolean).length === 1, 'Потрібен ключ Нової Пошти');
const settingsBody = z
  .object({
    name: title,
    isDefault: z.literal(true),
    senderRef: ref,
    contactRef: ref,
    warehouseRef: ref,
    codMode: z.enum(['TRANSFER', 'CONTROL']),
    senderPays: z.boolean(),
    weightGrams,
    lengthCm: size,
    widthCm: size,
    heightCm: size,
    description: contents.nullable(),
  })
  .partial();
const cityQuery = z.object({ q: z.string().trim().min(2).max(60) });
const warehouseQuery = z.object({ cityRef: ref, q: z.string().trim().max(60).optional() });

const parcelBody = z.object({
  senderId: z.uuid(),
  warehouseRef: ref,
  senderPays: z.boolean(),
  declared: z.number().int().min(100).max(100_000_000),
  cod: z.number().int().min(0).max(100_000_000),
  weightGrams,
  lengthCm: size,
  widthCm: size,
  heightCm: size,
});
const name = z.string().trim().min(2).max(60);
const waybillBody = parcelBody.extend({
  lastName: name,
  firstName: name,
  middleName: z.string().trim().max(60).optional(),
  phone: z
    .string()
    .transform((v) => normalizePhone(v) ?? '')
    .refine((v) => /^380\d{9}$/.test(v), 'Невірний номер телефону'),
  description: contents,
});
/** The address is the one in the order; the sender is kept at the marketplace. */
const marketplaceBody = waybillBody.omit({ senderId: true, warehouseRef: true });

@Controller('nova-poshta')
export class NovaPoshtaController {
  constructor(private readonly senders: PostSendersService) {}

  @Get('senders')
  list(@Auth() auth: AuthContext) {
    return this.senders.list(auth.organizationId);
  }

  @Post('senders')
  @RequireRole('ADMIN')
  create(@Auth() auth: AuthContext, @Body(new ZodPipe(createBody)) body: z.infer<typeof createBody>) {
    return body.shopId ? this.senders.createFromShop(auth, body.shopId) : this.senders.create(auth, body);
  }

  @Patch('senders/:id')
  @RequireRole('ADMIN')
  update(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(settingsBody)) body: z.infer<typeof settingsBody>) {
    return this.senders.update(auth, id, body);
  }

  @Put('senders/:id/key')
  @RequireRole('ADMIN')
  replaceKey(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(keyBody)) body: z.infer<typeof keyBody>) {
    return this.senders.replaceKey(auth, id, body.apiKey);
  }

  @Delete('senders/:id')
  @RequireRole('ADMIN')
  @HttpCode(204)
  async remove(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.senders.remove(auth, id);
  }

  /** Who may send from this account. */
  @Get('senders/:id/people')
  @RequireRole('ADMIN')
  people(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.senders.people(auth.organizationId, id);
  }

  @Get('cities')
  cities(@Query(new ZodPipe(cityQuery)) q: z.infer<typeof cityQuery>) {
    return this.senders.cities(q.q);
  }

  @Get('warehouses')
  warehouses(@Query(new ZodPipe(warehouseQuery)) q: z.infer<typeof warehouseQuery>) {
    return this.senders.warehouses(q.cityRef, q.q ?? '');
  }
}

@Controller('orders/:id/waybill')
export class WaybillsController {
  constructor(private readonly waybills: WaybillsService) {}

  @Get()
  draft(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.waybills.draft(auth.organizationId, id);
  }

  @Post('price')
  @HttpCode(200)
  price(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(parcelBody)) body: z.infer<typeof parcelBody>) {
    return this.waybills.price(auth.organizationId, id, body);
  }

  @Post()
  create(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(waybillBody)) body: z.infer<typeof waybillBody>) {
    return this.waybills.create(auth, id, body);
  }

  @Put()
  change(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(waybillBody)) body: z.infer<typeof waybillBody>) {
    return this.waybills.change(auth, id, body);
  }

  /** Posts that only the marketplace itself can make a waybill for. */
  @Get('marketplace')
  marketplaceDraft(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.waybills.marketplaceDraft(auth.organizationId, id);
  }

  @Post('marketplace')
  marketplaceCreate(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(marketplaceBody)) body: z.infer<typeof marketplaceBody>) {
    return this.waybills.marketplaceCreate(auth, id, body);
  }

  @Delete()
  @HttpCode(204)
  async remove(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.waybills.remove(auth, id);
  }

  @Get('label')
  @Header('Cache-Control', 'no-store')
  async label(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    const { number, pdf } = await this.waybills.label(auth.organizationId, id);
    return new StreamableFile(pdf, { type: 'application/pdf', disposition: `inline; filename="${number}.pdf"` });
  }
}

@Module({
  imports: [OrdersModule],
  controllers: [NovaPoshtaController, WaybillsController],
  providers: [NovaPoshtaApi, PostSendersService, WaybillsService, ParcelTracker],
})
export class NovaPoshtaModule {}
