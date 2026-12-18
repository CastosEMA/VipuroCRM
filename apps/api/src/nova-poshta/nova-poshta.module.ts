import { Body, Controller, Delete, Get, Header, HttpCode, Module, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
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
const cityQuery = z.object({ q: z.string().trim().min(2).max(60), door: z.literal('1').optional() });
const streetQuery = z.object({ cityRef: ref, q: z.string().trim().min(2).max(60) });
const warehouseQuery = z.object({ cityRef: ref, q: z.string().trim().max(60).optional() });

const door = z.object({
  cityRef: ref,
  cityName: z.string().trim().min(2).max(120),
  streetRef: ref,
  streetName: z.string().trim().min(2).max(120),
  house: z.string().trim().min(1).max(10),
  flat: z.string().trim().max(10).optional(),
});
const parcelFields = z.object({
  senderId: z.uuid(),
  warehouseRef: ref.optional(),
  door: door.optional(),
  senderPays: z.boolean(),
  declared: z.number().int().min(100).max(100_000_000),
  cod: z.number().int().min(0).max(100_000_000),
  codMode: z.enum(['TRANSFER', 'CONTROL']).optional(),
  weightGrams,
  lengthCm: size,
  widthCm: size,
  heightCm: size,
});
const oneDestination = (v: { warehouseRef?: string; door?: unknown }) => Boolean(v.warehouseRef) !== Boolean(v.door);
const parcelBody = parcelFields.refine(oneDestination, 'Виберіть відділення або адресу');
const name = z.string().trim().min(2).max(60);
const waybillBody = parcelFields
  .extend({
    lastName: name,
    firstName: name,
    middleName: z.string().trim().max(60).optional(),
    phone: z
      .string()
      .transform((v) => normalizePhone(v) ?? '')
      .refine((v) => /^380\d{9}$/.test(v), 'Невірний номер телефону'),
    description: contents,
  })
  .refine(oneDestination, 'Виберіть відділення або адресу');
/** The address is the one in the order; the sender is kept at the marketplace. */
const marketplaceBody = parcelFields
  .omit({ senderId: true, warehouseRef: true, door: true, codMode: true })
  .extend({
    lastName: name,
    firstName: name,
    middleName: z.string().trim().max(60).optional(),
    phone: z
      .string()
      .transform((v) => normalizePhone(v) ?? '')
      .refine((v) => /^380\d{9}$/.test(v), 'Невірний номер телефону'),
    description: contents,
  });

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
    return this.senders.cities(q.q, Boolean(q.door));
  }

  @Get('streets')
  streets(@Query(new ZodPipe(streetQuery)) q: z.infer<typeof streetQuery>) {
    return this.senders.streets(q.cityRef, q.q);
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

  /** A waybill made in the marketplace's cabinet becomes one that can be changed here. */
  @Post('adopt')
  @HttpCode(200)
  adopt(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.waybills.adopt(auth, id);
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

const manyOrders = z.object({ orderIds: z.array(z.uuid()).min(1).max(50) });

/** The same for many orders at once, from the orders list. */
@Controller('waybills')
export class ManyWaybillsController {
  constructor(private readonly waybills: WaybillsService) {}

  @Post()
  @HttpCode(200)
  create(@Auth() auth: AuthContext, @Body(new ZodPipe(manyOrders)) body: z.infer<typeof manyOrders>) {
    return this.waybills.createMany(auth, body.orderIds);
  }

  @Post('labels')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Header('Access-Control-Expose-Headers', 'X-Skipped')
  async labels(@Auth() auth: AuthContext, @Body(new ZodPipe(manyOrders)) body: z.infer<typeof manyOrders>, @Res({ passthrough: true }) res: Response) {
    const { pdf, skipped } = await this.waybills.labels(auth.organizationId, body.orderIds);
    // Order numbers are plain characters, so a header carries them.
    if (skipped.length) res.setHeader('X-Skipped', skipped.map(encodeURIComponent).join(','));
    return new StreamableFile(pdf, { type: 'application/pdf', disposition: 'inline; filename="labels.pdf"' });
  }
}

@Module({
  imports: [OrdersModule],
  controllers: [NovaPoshtaController, WaybillsController, ManyWaybillsController],
  providers: [NovaPoshtaApi, PostSendersService, WaybillsService, ParcelTracker],
})
export class NovaPoshtaModule {}
