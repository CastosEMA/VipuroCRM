import { BadGatewayException, BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { toMinor } from '../common/money.js';
import { PrismaService } from '../database/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { OrderStatus } from '../generated/prisma/enums.js';
import { ShopCredentialsService } from '../shops/shop-credentials.service.js';
import { NovaPoshtaApi, NovaPoshtaError, type NpWarehouse } from './nova-poshta.api.js';
import { isNpNumber, kyivDate, paysOnDelivery, recipientOf } from './nova-poshta.rules.js';
import { npFailure, PostAccountService } from './post-account.service.js';

const SENDABLE: readonly OrderStatus[] = ['NEW', 'CONFIRMED', 'PAID', 'SHIPPED'];
/** A claim this old belongs to a request that died half way. */
const STALE_MS = 3 * 60_000;

export interface ParcelInput {
  warehouseRef: string;
  senderPays: boolean;
  /** Minor units. */
  declared: number;
  cod: number;
  weightGrams: number;
  lengthCm: number;
  widthCm: number;
  heightCm: number;
}
export interface WaybillInput extends ParcelInput {
  lastName: string;
  firstName: string;
  middleName?: string;
  phone: string;
  description: string;
}

type Account = Awaited<ReturnType<PostAccountService['withKey']>>;
interface SavedDocument {
  Ref: string;
  IntDocNumber: string;
  CostOnSite?: string | number;
  EstimatedDeliveryDate?: string;
}

/** Minor units -> "1399" or "1399.5", as Nova Poshta takes it. */
const uah = (minor: number) => String(minor / 100);

@Injectable()
export class WaybillsService {
  private readonly logger = new Logger(WaybillsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: PostAccountService,
    private readonly api: NovaPoshtaApi,
    private readonly shops: ShopCredentialsService,
    private readonly audit: AuditService,
  ) {}

  /** The form filled in from the order; the seller checks it and sends. */
  async draft(organizationId: string, orderId: string) {
    const order = await this.order(organizationId, orderId, true);
    const account = await this.accounts.get(organizationId);
    if (!account.connected) throw new BadRequestException('Спершу підключіть Нову Пошту в «Налаштуваннях».');
    const { warehouseRef, ...person } = recipientOf(order);
    const w = warehouseRef ? await this.accounts.warehouse(warehouseRef).catch(() => null) : null;
    const goods = Math.min(order.subtotal, order.total);
    return {
      ...person,
      warehouse: w && { ref: w.Ref, name: `${w.CityDescription}, ${w.Description}` },
      /** As the marketplace wrote it, to compare with. */
      address: order.deliveryAddress,
      declared: goods,
      cod: paysOnDelivery(order) ? goods : 0,
      senderPays: account.senderPays,
      weightGrams: account.weightGrams,
      lengthCm: account.lengthCm,
      widthCm: account.widthCm,
      heightCm: account.heightCm,
      description: account.description || order.items[0]?.name.slice(0, 50).trim() || 'Товар',
    };
  }

  async price(organizationId: string, orderId: string, input: ParcelInput) {
    await this.order(organizationId, orderId);
    const account = await this.accounts.withKey(organizationId);
    const w = await this.destination(input.warehouseRef);
    try {
      return await this.quote(account, w, input);
    } catch (err) {
      throw npFailure(err);
    }
  }

  async create(auth: AuthContext, orderId: string, input: WaybillInput) {
    const order = await this.order(auth.organizationId, orderId);
    if (!SENDABLE.includes(order.status)) throw new BadRequestException('Для цього замовлення ТТН уже не потрібна.');
    if (order.trackingNumber) throw new BadRequestException(`У замовленні вже є ТТН ${order.trackingNumber}.`);
    const account = await this.accounts.withKey(auth.organizationId);
    if (!account.senderRef || !account.contactRef || !account.contactPhone || !account.cityRef || !account.warehouseRef) {
      throw new BadRequestException('У «Налаштуваннях» виберіть, хто відправляє і з якого відділення.');
    }
    const w = await this.destination(input.warehouseRef);
    const claim = await this.claim(auth, orderId, input, w);

    let saved: SavedDocument;
    let saving = false;
    try {
      const [recipient] = await this.api.call<{ Ref: string; ContactPerson?: { data?: { Ref: string }[] } }>(account.apiKey, 'Counterparty', 'save', {
        CounterpartyProperty: 'Recipient',
        CounterpartyType: 'PrivatePerson',
        FirstName: input.firstName,
        LastName: input.lastName,
        MiddleName: input.middleName ?? '',
        Phone: input.phone,
        Email: '',
      });
      const contactRef = recipient?.ContactPerson?.data?.[0]?.Ref;
      if (!recipient || !contactRef) throw new NovaPoshtaError('Нова Пошта не прийняла отримувача. Перевірте ім’я та телефон.', true);
      saving = true;
      const [doc] = await this.api.call<SavedDocument>(
        account.apiKey,
        'InternetDocument',
        'save',
        {
          ...this.parcel(account, w, input),
          PayerType: input.senderPays ? 'Sender' : 'Recipient',
          PaymentMethod: 'Cash',
          DateTime: kyivDate(new Date()),
          Description: input.description,
          Sender: account.senderRef,
          ContactSender: account.contactRef,
          SendersPhone: account.contactPhone,
          SenderAddress: account.warehouseRef,
          Recipient: recipient.Ref,
          ContactRecipient: contactRef,
          RecipientsPhone: input.phone,
          RecipientAddress: w.Ref,
          // So that the order can be found in the Nova Poshta cabinet too.
          InfoRegClientBarcodes: order.number,
          ...this.cod(account, input.cod),
        },
        { write: true },
      );
      if (!doc?.IntDocNumber || !doc.Ref) throw new NovaPoshtaError('Нова Пошта не повернула номер накладної.', false);
      saved = doc;
    } catch (err) {
      if (saving && !(err instanceof NovaPoshtaError && err.refused)) {
        await this.prisma.waybill.update({ where: { id: claim.id }, data: { state: 'UNKNOWN' } });
        throw new BadGatewayException('Нова Пошта не відповіла, тому невідомо, чи створилася накладна. Перевірте в кабінеті Нової Пошти, перш ніж створювати ще раз.');
      }
      await this.prisma.waybill.delete({ where: { id: claim.id } });
      throw npFailure(err);
    }

    const number = String(saved.IntDocNumber);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.waybill.update({
          where: { id: claim.id },
          data: { state: 'CREATED', documentRef: saved.Ref, number, deliveryCost: toMinor(saved.CostOnSite) || null, estimatedDate: saved.EstimatedDeliveryDate || null },
        });
        await tx.order.update({ where: { id: orderId }, data: { trackingNumber: number, deliveryProvider: 'nova_poshta' } });
        await tx.orderEvent.create({ data: { orderId, userId: auth.userId, type: 'TRACKING_SET', data: { trackingNumber: number, provider: 'nova_poshta', source: 'waybill' } } });
        await this.audit.record(auth, { action: 'waybill.created', entityType: 'Order', entityId: orderId, data: { number } }, tx);
      });
    } catch (err) {
      this.logger.error({ orderId, number, err }, 'Waybill exists at Nova Poshta but was not saved here');
      await this.prisma.waybill.update({ where: { id: claim.id }, data: { state: 'UNKNOWN', number, documentRef: saved.Ref } }).catch(() => undefined);
      throw err;
    }
    // Nice to know, not worth failing for.
    if (input.cod > 0) {
      const codFee = await this.quote(account, w, input).then((q) => q.codFee, () => null);
      if (codFee !== null) await this.prisma.waybill.updateMany({ where: { id: claim.id }, data: { codFee } });
    }
    return { number, warning: await this.tellMarketplace(auth.organizationId, order, number) };
  }

  /** Removes the waybill at Nova Poshta; possible until the parcel is handed over. */
  async remove(auth: AuthContext, orderId: string) {
    const order = await this.order(auth.organizationId, orderId);
    const waybill = await this.prisma.waybill.findUnique({ where: { orderId } });
    if (!waybill) throw new NotFoundException('Накладну не знайдено');
    if (waybill.state === 'CREATING' && Date.now() - waybill.createdAt.getTime() < STALE_MS) throw new ConflictException('ТТН ще створюється. Зачекайте хвилину.');
    if (waybill.documentRef) {
      const { apiKey } = await this.accounts.withKey(auth.organizationId);
      try {
        await this.api.call(apiKey, 'InternetDocument', 'delete', { DocumentRefs: [waybill.documentRef] }, { write: true });
      } catch (err) {
        throw npFailure(err);
      }
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.waybill.delete({ where: { id: waybill.id } });
      if (waybill.number && order.trackingNumber === waybill.number) await tx.order.update({ where: { id: orderId }, data: { trackingNumber: null } });
      if (waybill.number) await tx.orderEvent.create({ data: { orderId, userId: auth.userId, type: 'TRACKING_SET', data: { trackingNumber: null, removed: waybill.number } } });
      await this.audit.record(auth, { action: 'waybill.deleted', entityType: 'Order', entityId: orderId, data: { number: waybill.number } }, tx);
    });
  }

  /** Works for any parcel of the connected Nova Poshta account, also for one made elsewhere. */
  async label(organizationId: string, orderId: string) {
    const { trackingNumber } = await this.order(organizationId, orderId);
    if (!isNpNumber(trackingNumber)) throw new BadRequestException('У замовленні немає ТТН Нової Пошти.');
    const { apiKey } = await this.accounts.withKey(organizationId);
    try {
      return { number: trackingNumber, pdf: await this.api.label(apiKey, trackingNumber) };
    } catch (err) {
      throw npFailure(err);
    }
  }

  /** Taken before the request: two clicks or two people never make two waybills. */
  private async claim(auth: AuthContext, orderId: string, input: WaybillInput, w: NpWarehouse) {
    try {
      return await this.prisma.waybill.create({
        data: {
          organizationId: auth.organizationId,
          orderId,
          recipientName: [input.lastName, input.firstName, input.middleName].filter(Boolean).join(' '),
          recipientPhone: input.phone,
          address: `${w.CityDescription}, ${w.Description}`,
          senderPays: input.senderPays,
          declared: input.declared,
          cod: input.cod,
          createdById: auth.userId,
        },
        select: { id: true },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException('ТТН для цього замовлення вже створюється. Оновіть сторінку.');
      throw err;
    }
  }

  /** The waybill exists either way, so a refusal is a warning, not a failure. */
  private async tellMarketplace(organizationId: string, order: { shopId: string; externalId: string }, number: string): Promise<string | null> {
    const { shop, adapter, creds } = await this.shops.forShop(organizationId, order.shopId);
    if (!adapter.capabilities.tracking) return null;
    if (shop.writeLocked) return `Магазин «${shop.name}» закрито від змін, тому впишіть цей номер у кабінеті маркетплейсу самі.`;
    try {
      await adapter.pushTracking(creds, order.externalId, number, 'nova_poshta');
      return null;
    } catch (err) {
      return `Маркетплейс не прийняв номер, впишіть його там самі. ${(err as Error).message}`;
    }
  }

  private cod(account: Account, cod: number) {
    if (cod <= 0) return {};
    if (account.codMode === 'CONTROL') return { AfterpaymentOnGoodsCost: uah(cod) };
    return { BackwardDeliveryData: [{ PayerType: 'Recipient', CargoType: 'Money', RedeliveryString: uah(cod) }] };
  }

  private parcel(account: Account, w: NpWarehouse, p: ParcelInput) {
    const weight = String(p.weightGrams / 1000);
    return {
      CitySender: account.cityRef,
      CityRecipient: w.CityRef,
      ServiceType: w.CategoryOfWarehouse === 'Postomat' ? 'WarehousePostomat' : 'WarehouseWarehouse',
      CargoType: 'Parcel',
      SeatsAmount: '1',
      Weight: weight,
      Cost: uah(p.declared),
      OptionsSeat: [{ weight, volumetricLength: String(p.lengthCm), volumetricWidth: String(p.widthCm), volumetricHeight: String(p.heightCm) }],
    };
  }

  private async quote(account: Account, w: NpWarehouse, p: ParcelInput) {
    const transfer = p.cod > 0 && account.codMode === 'TRANSFER';
    const [q] = await this.api.call<{ Cost?: number | string; CostRedelivery?: number | string }>(account.apiKey, 'InternetDocument', 'getDocumentPrice', {
      ...this.parcel(account, w, p),
      ...(transfer ? { RedeliveryCalculate: { CargoType: 'Money', Amount: uah(p.cod) } } : {}),
    });
    return { delivery: q?.Cost == null ? null : toMinor(Number(q.Cost)), codFee: transfer && q?.CostRedelivery ? toMinor(Number(q.CostRedelivery)) : null };
  }

  private async destination(ref: string) {
    const w = await this.accounts.warehouse(ref);
    if (!w) throw new BadRequestException('Нова Пошта не знає такого відділення. Виберіть інше.');
    return w;
  }

  private async order(organizationId: string, id: string, withRaw = false) {
    const order = await this.prisma.order.findFirst({ where: { id, organizationId }, omit: { raw: !withRaw }, include: { items: { orderBy: { id: 'asc' }, select: { name: true } } } });
    if (!order) throw new NotFoundException('Order not found');
    return order;
  }
}
