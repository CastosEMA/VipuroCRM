import { Body, Controller, Delete, Get, Header, HttpCode, Module, Param, ParseUUIDPipe, Patch, Post, Put, Query, StreamableFile } from '@nestjs/common';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types.js';
import { Auth, RequireRole } from '../auth/decorators.js';
import { normalizePhone } from '../common/phone.js';
import { ZodPipe } from '../common/zod.js';
import { OrdersModule } from '../orders/orders.module.js';
import { NovaPoshtaApi } from './nova-poshta.api.js';
import { ParcelTracker } from './parcel-tracker.js';
import { PostAccountService } from './post-account.service.js';
import { WaybillsService } from './waybills.service.js';

const ref = z.string().regex(/^[0-9a-f-]{36}$/i, 'Виберіть зі списку');
const size = z.number().int().min(1).max(300);
const weightGrams = z.number().int().min(100).max(30_000);
const contents = z.string().trim().min(3).max(100);

const keyBody = z.object({ apiKey: z.string().trim().regex(/^[0-9a-f]{32}$/i, 'Ключ Нової Пошти має 32 символи') });
const settingsBody = z
  .object({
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

@Controller('nova-poshta')
export class NovaPoshtaController {
  constructor(private readonly accounts: PostAccountService) {}

  @Get('account')
  account(@Auth() auth: AuthContext) {
    return this.accounts.get(auth.organizationId);
  }

  @Put('account')
  @RequireRole('ADMIN')
  connect(@Auth() auth: AuthContext, @Body(new ZodPipe(keyBody)) body: z.infer<typeof keyBody>) {
    return this.accounts.connect(auth, body.apiKey);
  }

  @Patch('account')
  @RequireRole('ADMIN')
  update(@Auth() auth: AuthContext, @Body(new ZodPipe(settingsBody)) body: z.infer<typeof settingsBody>) {
    return this.accounts.update(auth, body);
  }

  @Delete('account')
  @RequireRole('ADMIN')
  @HttpCode(204)
  async disconnect(@Auth() auth: AuthContext) {
    await this.accounts.disconnect(auth);
  }

  @Get('senders')
  @RequireRole('ADMIN')
  senders(@Auth() auth: AuthContext) {
    return this.accounts.listSenders(auth.organizationId);
  }

  @Get('cities')
  cities(@Query(new ZodPipe(cityQuery)) q: z.infer<typeof cityQuery>) {
    return this.accounts.cities(q.q);
  }

  @Get('warehouses')
  warehouses(@Query(new ZodPipe(warehouseQuery)) q: z.infer<typeof warehouseQuery>) {
    return this.accounts.warehouses(q.cityRef, q.q ?? '');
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
  providers: [NovaPoshtaApi, PostAccountService, WaybillsService, ParcelTracker],
})
export class NovaPoshtaModule {}
