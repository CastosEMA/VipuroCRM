import { BadGatewayException, BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { toMinor } from '../common/money.js';
import { PrismaService } from '../database/prisma.service.js';
import { type MadeMarketplaceWaybill, MarketplaceError, type MarketplaceWaybillInput, type PostCarrier, ShopLockedError } from '../marketplaces/marketplace.types.js';
import { Prisma } from '../generated/prisma/client.js';
import type { OrderStatus } from '../generated/prisma/enums.js';
import { ShopCredentialsService } from '../shops/shop-credentials.service.js';
import { NovaPoshtaApi, NovaPoshtaError, type NpWarehouse } from './nova-poshta.api.js';
import { isNpNumber, kyivDate, paysOnDelivery, recipientOf } from './nova-poshta.rules.js';
import { npFailure, PostSendersService } from './post-senders.service.js';

const SENDABLE: readonly OrderStatus[] = ['NEW', 'CONFIRMED', 'PAID', 'SHIPPED'];
/** A claim this old belongs to a request that died half way. */
const STALE_MS = 3 * 60_000;

export interface ParcelInput {
  senderId: string;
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

type Sender = Awaited<ReturnType<PostSendersService['withKey']>>;
interface SavedDocument {
  Ref: string;
  IntDocNumber: string;
  CostOnSite?: string | number;
  EstimatedDeliveryDate?: string;
}

/** Minor units -> "1399" or "1399.5", as Nova Poshta takes it. */
const uah = (minor: number) => String(minor / 100);
const placeOf = (w: NpWarehouse) => `${w.CityDescription}, ${w.Description}`;
const costOf = (d: SavedDocument) => ({ deliveryCost: toMinor(d.CostOnSite) || null, estimatedDate: d.EstimatedDeliveryDate || null });

/** What the order card shows, and the form to open again for a change. */
const shown = (input: MarketplaceWaybillInput) => ({
  recipientName: [input.lastName, input.firstName, input.middleName].filter(Boolean).join(' '),
  recipientPhone: input.phone,
  senderPays: input.senderPays,
  declared: input.declared,
  cod: input.cod,
  form: { ...input },
});

/** A marketplace error as an answer to the person. */
function rethrow(err: unknown): never {
  if (err instanceof MarketplaceError) throw err.retryable ? new BadGatewayException(err.message) : new BadRequestException(err.message);
  throw err;
}

@Injectable()
export class WaybillsService {
  private readonly logger = new Logger(WaybillsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly senders: PostSendersService,
    private readonly api: NovaPoshtaApi,
    private readonly shops: ShopCredentialsService,
    private readonly audit: AuditService,
  ) {}

  /** The form filled in from the order; the seller checks it and sends. */
  async draft(organizationId: string, orderId: string) {
    const order = await this.order(organizationId, orderId, true);
    const current = await this.senders.forShop(organizationId, order.shopId);
    if (!current) throw new BadRequestException('Спершу підключіть Нову Пошту.');
    const { warehouseRef, ...person } = recipientOf(order);
    const w = warehouseRef ? await this.senders.warehouse(warehouseRef).catch(() => null) : null;
    const goods = Math.min(order.subtotal, order.total);
    return {
      ...person,
      senderId: current.id,
      warehouse: w && { ref: w.Ref, name: `${w.CityDescription}, ${w.Description}` },
      /** As the marketplace wrote it, to compare with. */
      address: order.deliveryAddress,
      declared: goods,
      cod: paysOnDelivery(order) ? goods : 0,
      /** Unless the sender has a text of their own. */
      contents: order.items[0]?.name.slice(0, 50).trim() || 'Товар',
    };
  }

  async price(organizationId: string, orderId: string, input: ParcelInput) {
    await this.order(organizationId, orderId);
    const sender = await this.senders.withKey(organizationId, input.senderId);
    const w = await this.destination(input.warehouseRef);
    try {
      return await this.quote(sender, w, input);
    } catch (err) {
      throw npFailure(err);
    }
  }

  async create(auth: AuthContext, orderId: string, input: WaybillInput) {
    const order = await this.order(auth.organizationId, orderId);
    this.assertNeeded(order);
    const sender = await this.senders.withKey(auth.organizationId, input.senderId);
    if (!sender.senderRef || !sender.contactRef || !sender.contactPhone || !sender.cityRef || !sender.warehouseRef) {
      throw new BadRequestException(`Для відправника «${sender.name}» виберіть людину й відділення.`);
    }
    const w = await this.destination(input.warehouseRef);
    const claim = await this.claim(auth, orderId, { ...shown(input), address: placeOf(w), postSenderId: sender.id, senderName: sender.name });

    let saved: SavedDocument;
    const step = { saving: false };
    try {
      saved = await this.document(sender, w, input, order.number, step);
    } catch (err) {
      if (step.saving && !(err instanceof NovaPoshtaError && err.refused)) {
        await this.prisma.waybill.update({ where: { id: claim.id }, data: { state: 'UNKNOWN' } });
        throw new BadGatewayException('Нова Пошта не відповіла, тому невідомо, чи створилася накладна. Перевірте в кабінеті Нової Пошти, перш ніж створювати ще раз.');
      }
      await this.prisma.waybill.delete({ where: { id: claim.id } });
      throw npFailure(err);
    }
    const number = String(saved.IntDocNumber);
    await this.keep(auth, orderId, claim.id, number, 'nova_poshta', { documentRef: saved.Ref, ...costOf(saved) });
    await this.saveCodFee(claim.id, sender, w, input);
    return { number, warning: await this.tellMarketplace(auth.organizationId, order, number) };
  }

  /** The same waybill with other data; Nova Poshta allows it until the parcel is handed over. */
  async change(auth: AuthContext, orderId: string, input: WaybillInput) {
    const order = await this.order(auth.organizationId, orderId);
    const waybill = await this.prisma.waybill.findUnique({ where: { orderId } });
    if (!waybill || waybill.state !== 'CREATED' || !waybill.documentRef || waybill.number !== order.trackingNumber) throw new NotFoundException('Накладну не знайдено');
    if (!waybill.postSenderId) throw new BadRequestException('Відправника цієї ТТН уже прибрано з CRM. Змініть її в кабінеті Нової Пошти.');
    // Another account cannot change it.
    if (input.senderId !== waybill.postSenderId) throw new BadRequestException('Відправника в готовій ТТН змінити не можна. Видаліть її і створіть нову.');
    // Their docs do not say that a sum left out is taken off, and the buyer would pay twice.
    if (waybill.cod > 0 && input.cod === 0) throw new BadRequestException('Щоб прибрати післяплату, видаліть ТТН і створіть нову.');
    const sender = await this.senders.withKey(auth.organizationId, waybill.postSenderId);
    const w = await this.destination(input.warehouseRef);
    const step = { saving: false };
    let saved: SavedDocument;
    try {
      saved = await this.document(sender, w, input, order.number, step, waybill.documentRef);
    } catch (err) {
      // Unlike a new one, a change can simply be sent again.
      if (step.saving && !(err instanceof NovaPoshtaError && err.refused)) throw new BadGatewayException('Нова Пошта не відповіла, тому невідомо, чи збереглися зміни. Натисніть «Зберегти» ще раз.');
      throw npFailure(err);
    }
    const number = String(saved.IntDocNumber);
    await this.prisma.$transaction(async (tx) => {
      await tx.waybill.update({ where: { id: waybill.id }, data: { ...shown(input), address: placeOf(w), number, documentRef: saved.Ref, codFee: null, ...costOf(saved) } });
      if (number !== order.trackingNumber) await tx.order.update({ where: { id: orderId }, data: { trackingNumber: number } });
      await tx.orderEvent.create({ data: { orderId, userId: auth.userId, type: 'TRACKING_SET', data: { trackingNumber: number, provider: 'nova_poshta', source: 'change' } } });
      await this.audit.record(auth, { action: 'waybill.changed', entityType: 'Order', entityId: orderId, data: { number } }, tx);
    });
    await this.saveCodFee(waybill.id, sender, w, input);
    return { number, warning: number === order.trackingNumber ? null : await this.tellMarketplace(auth.organizationId, order, number) };
  }

  // ── Waybills the marketplace makes itself ──
  async marketplaceDraft(organizationId: string, orderId: string) {
    const order = await this.order(organizationId, orderId, true);
    const { post, creds, carrier } = await this.marketplacePost(order);
    const found = await post.draft(creds, carrier, order.externalId).catch(rethrow);
    const { warehouseRef: _, ...person } = recipientOf(order);
    const goods = Math.min(order.subtotal, order.total);
    return {
      ...person,
      ...found,
      address: found.address || order.deliveryAddress,
      declared: goods,
      cod: paysOnDelivery(order) ? goods : 0,
      contents: (found.contents || order.items[0]?.name || 'Товар').slice(0, 50).trim(),
    };
  }

  async marketplaceCreate(auth: AuthContext, orderId: string, input: MarketplaceWaybillInput) {
    const order = await this.order(auth.organizationId, orderId);
    this.assertNeeded(order);
    const { post, creds, carrier, shop } = await this.marketplacePost(order);
    if (shop.writeLocked) return rethrow(new ShopLockedError(shop.name));
    const { sender, address } = await post.draft(creds, carrier, order.externalId).catch(rethrow);
    const send = await post.prepare(creds, carrier, order.externalId, input).catch(rethrow);
    const claim = await this.claim(auth, orderId, { ...shown(input), address: address || order.deliveryAddress || '—', carrier, senderName: sender });
    let made: MadeMarketplaceWaybill;
    try {
      made = await send();
    } catch (err) {
      if (!(err instanceof MarketplaceError) || err.retryable) {
        await this.prisma.waybill.update({ where: { id: claim.id }, data: { state: 'UNKNOWN' } });
        throw new BadGatewayException('Rozetka не відповіла, тому невідомо, чи створилася накладна. Перевірте в кабінеті Rozetka, перш ніж створювати ще раз.');
      }
      await this.prisma.waybill.delete({ where: { id: claim.id } });
      return rethrow(err);
    }
    const { number, ...cost } = made;
    await this.keep(auth, orderId, claim.id, number, carrier, cost);
    return { number, warning: await this.tellMarketplace(auth.organizationId, order, number) };
  }

  private async marketplacePost(order: { organizationId: string; shopId: string; deliveryProvider: string | null }) {
    const { shop, adapter, creds } = await this.shops.forShop(order.organizationId, order.shopId);
    const carrier = order.deliveryProvider as PostCarrier;
    if (!adapter.post?.creates.includes(carrier)) throw new BadRequestException('ТТН для цієї доставки CRM створити не може.');
    return { shop, creds, carrier, post: adapter.post };
  }

  private assertNeeded(order: { status: OrderStatus; trackingNumber: string | null }) {
    if (!SENDABLE.includes(order.status)) throw new BadRequestException('Для цього замовлення ТТН уже не потрібна.');
    if (order.trackingNumber) throw new BadRequestException(`У замовленні вже є ТТН ${order.trackingNumber}.`);
  }

  /** Saves a waybill at Nova Poshta: a new one, or the given one with other data. */
  private async document(sender: Sender, w: NpWarehouse, input: WaybillInput, orderNumber: string, step: { saving: boolean }, ref?: string): Promise<SavedDocument> {
    const [recipient] = await this.api.call<{ Ref: string; ContactPerson?: { data?: { Ref: string }[] } }>(sender.apiKey, 'Counterparty', 'save', {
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
    step.saving = true;
    const [doc] = await this.api.call<SavedDocument>(
      sender.apiKey,
      'InternetDocument',
      ref ? 'update' : 'save',
      {
        ...(ref ? { Ref: ref } : {}),
        ...this.parcel(sender, w, input),
        PayerType: input.senderPays ? 'Sender' : 'Recipient',
        PaymentMethod: 'Cash',
        DateTime: kyivDate(new Date()),
        Description: input.description,
        Sender: sender.senderRef,
        ContactSender: sender.contactRef,
        SendersPhone: sender.contactPhone,
        SenderAddress: sender.warehouseRef,
        Recipient: recipient.Ref,
        ContactRecipient: contactRef,
        RecipientsPhone: input.phone,
        RecipientAddress: w.Ref,
        // So that the order can be found in the Nova Poshta cabinet too.
        InfoRegClientBarcodes: orderNumber,
        ...this.cod(sender, input.cod),
      },
      { write: true },
    );
    if (!doc?.IntDocNumber || !doc.Ref) throw new NovaPoshtaError('Нова Пошта не повернула номер накладної.', false);
    return doc;
  }

  /** The waybill exists: write it down in the order. */
  private async keep(auth: AuthContext, orderId: string, id: string, number: string, carrier: PostCarrier, data: { documentRef?: string; deliveryCost: number | null; estimatedDate: string | null }) {
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.waybill.update({ where: { id }, data: { state: 'CREATED', number, ...data } });
        await tx.order.update({ where: { id: orderId }, data: { trackingNumber: number, deliveryProvider: carrier } });
        await tx.orderEvent.create({ data: { orderId, userId: auth.userId, type: 'TRACKING_SET', data: { trackingNumber: number, provider: carrier, source: 'waybill' } } });
        await this.audit.record(auth, { action: 'waybill.created', entityType: 'Order', entityId: orderId, data: { number } }, tx);
      });
    } catch (err) {
      this.logger.error({ orderId, number, err }, 'Waybill exists at the post but was not saved here');
      await this.prisma.waybill.update({ where: { id }, data: { state: 'UNKNOWN', number, documentRef: data.documentRef } }).catch(() => undefined);
      throw err;
    }
  }

  /** Nice to know, not worth failing for. */
  private async saveCodFee(id: string, sender: Sender, w: NpWarehouse, input: ParcelInput) {
    if (input.cod <= 0) return;
    const codFee = await this.quote(sender, w, input).then((q) => q.codFee, () => null);
    if (codFee !== null) await this.prisma.waybill.updateMany({ where: { id }, data: { codFee } });
  }

  /** Removes the waybill at Nova Poshta; possible until the parcel is handed over. */
  async remove(auth: AuthContext, orderId: string) {
    const order = await this.order(auth.organizationId, orderId);
    const waybill = await this.prisma.waybill.findUnique({ where: { orderId } });
    if (!waybill) throw new NotFoundException('Накладну не знайдено');
    if (waybill.state === 'CREATING' && Date.now() - waybill.createdAt.getTime() < STALE_MS) throw new ConflictException('ТТН ще створюється. Зачекайте хвилину.');
    if (waybill.state === 'CREATED' && waybill.carrier !== 'nova_poshta') throw new BadRequestException('Rozetka не дає видаляти ТТН через CRM. Видаліть її в кабінеті Rozetka.');
    if (waybill.documentRef) {
      if (!waybill.postSenderId) throw new BadRequestException('Відправника цієї ТТН уже прибрано з CRM. Видаліть її в кабінеті Нової Пошти.');
      const { apiKey } = await this.senders.withKey(auth.organizationId, waybill.postSenderId);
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

  /** Works for any parcel of the connected Nova Poshta accounts, also for one made elsewhere, and for what the marketplace prints. */
  async label(organizationId: string, orderId: string) {
    const { trackingNumber, shopId, deliveryProvider } = await this.order(organizationId, orderId);
    if (!trackingNumber) throw new BadRequestException('У замовленні ще немає ТТН.');
    const { adapter, creds } = await this.shops.forShop(organizationId, shopId);
    const other = deliveryProvider as PostCarrier;
    if (other !== 'nova_poshta' && adapter.post?.labels.includes(other)) return { number: trackingNumber, pdf: await adapter.post.label(creds, other, trackingNumber).catch(rethrow) };
    if (!isNpNumber(trackingNumber)) throw new BadRequestException('Для цієї посилки CRM наклейку не друкує.');
    const waybill = await this.prisma.waybill.findFirst({ where: { orderId, number: trackingNumber }, select: { postSenderId: true } });
    const current = await this.senders.forShop(organizationId, shopId);
    let failure: unknown = new BadRequestException('Спершу підключіть Нову Пошту.');
    // Whose parcel it is cannot be asked, but only its own account gives the sticker.
    for (const apiKey of await this.senders.keys(organizationId, [waybill?.postSenderId, current?.id])) {
      try {
        return { number: trackingNumber, pdf: await this.api.label(apiKey, trackingNumber) };
      } catch (err) {
        failure = err;
        if (!(err instanceof NovaPoshtaError && err.refused)) break;
      }
    }
    // The marketplace may have a key of its own.
    if (adapter.post) {
      try {
        return { number: trackingNumber, pdf: await adapter.post.label(creds, 'nova_poshta', trackingNumber) };
      } catch (err) {
        // With a key here, what Nova Poshta itself said explains more.
        if (!(failure instanceof NovaPoshtaError)) rethrow(err);
      }
    }
    throw npFailure(failure);
  }

  /** Taken before the request: two clicks or two people never make two waybills. */
  private async claim(auth: AuthContext, orderId: string, data: ReturnType<typeof shown> & { address: string; carrier?: string; postSenderId?: string; senderName: string | null }) {
    try {
      return await this.prisma.waybill.create({
        data: {
          organizationId: auth.organizationId,
          orderId,
          ...data,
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

  private cod(sender: Sender, cod: number) {
    if (cod <= 0) return {};
    if (sender.codMode === 'CONTROL') return { AfterpaymentOnGoodsCost: uah(cod) };
    return { BackwardDeliveryData: [{ PayerType: 'Recipient', CargoType: 'Money', RedeliveryString: uah(cod) }] };
  }

  private parcel(sender: Sender, w: NpWarehouse, p: ParcelInput) {
    const weight = String(p.weightGrams / 1000);
    return {
      CitySender: sender.cityRef,
      CityRecipient: w.CityRef,
      ServiceType: w.CategoryOfWarehouse === 'Postomat' ? 'WarehousePostomat' : 'WarehouseWarehouse',
      CargoType: 'Parcel',
      SeatsAmount: '1',
      Weight: weight,
      Cost: uah(p.declared),
      OptionsSeat: [{ weight, volumetricLength: String(p.lengthCm), volumetricWidth: String(p.widthCm), volumetricHeight: String(p.heightCm) }],
    };
  }

  private async quote(sender: Sender, w: NpWarehouse, p: ParcelInput) {
    const transfer = p.cod > 0 && sender.codMode === 'TRANSFER';
    const [q] = await this.api.call<{ Cost?: number | string; CostRedelivery?: number | string }>(sender.apiKey, 'InternetDocument', 'getDocumentPrice', {
      ...this.parcel(sender, w, p),
      ...(transfer ? { RedeliveryCalculate: { CargoType: 'Money', Amount: uah(p.cod) } } : {}),
    });
    return { delivery: q?.Cost == null ? null : toMinor(Number(q.Cost)), codFee: transfer && q?.CostRedelivery ? toMinor(Number(q.CostRedelivery)) : null };
  }

  private async destination(ref: string) {
    const w = await this.senders.warehouse(ref);
    if (!w) throw new BadRequestException('Нова Пошта не знає такого відділення. Виберіть інше.');
    return w;
  }

  private async order(organizationId: string, id: string, withRaw = false) {
    const order = await this.prisma.order.findFirst({ where: { id, organizationId }, omit: { raw: !withRaw }, include: { items: { orderBy: { id: 'asc' }, select: { name: true } } } });
    if (!order) throw new NotFoundException('Order not found');
    return order;
  }
}
