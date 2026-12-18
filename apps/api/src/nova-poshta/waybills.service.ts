import { BadGatewayException, BadRequestException, ConflictException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PDFDocument } from 'pdf-lib';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { toMinor } from '../common/money.js';
import { normalizePhone } from '../common/phone.js';
import { PrismaService } from '../database/prisma.service.js';
import { type MadeMarketplaceWaybill, MarketplaceError, type MarketplaceWaybillInput, type PostCarrier, ShopLockedError } from '../marketplaces/marketplace.types.js';
import { Prisma } from '../generated/prisma/client.js';
import type { CodMode, OrderStatus } from '../generated/prisma/enums.js';
import { ShopCredentialsService } from '../shops/shop-credentials.service.js';
import { NovaPoshtaApi, NovaPoshtaError, type NpWarehouse } from './nova-poshta.api.js';
import { isNpNumber, kyivDate, paysOnDelivery, recipientOf, splitName } from './nova-poshta.rules.js';
import { npFailure, PostSendersService } from './post-senders.service.js';

const SENDABLE: readonly OrderStatus[] = ['NEW', 'CONFIRMED', 'PAID', 'SHIPPED'];
/** A claim this old belongs to a request that died half way. */
const STALE_MS = 3 * 60_000;

/** A parcel brought to the door by a courier. */
export interface Door {
  cityRef: string;
  cityName: string;
  streetRef: string;
  streetName: string;
  house: string;
  flat?: string;
}
export interface ParcelInput {
  senderId: string;
  /** A branch or a parcel locker, or else `door`. */
  warehouseRef?: string;
  door?: Door;
  senderPays: boolean;
  /** Minor units. */
  declared: number;
  cod: number;
  /** How the money comes back; the sender's own way unless the waybill was made with another one. */
  codMode?: CodMode;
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
/** Where the parcel goes, as Nova Poshta needs it. */
interface Place {
  cityRef: string;
  serviceType: string;
  name: string;
  warehouseRef?: string;
  door?: Door;
}
/** What Nova Poshta tells the account a waybill belongs to; every field may be missing. */
interface FoundDocument {
  Ref?: string;
  IntDocNumber?: string;
  StatusCode?: string;
  WarehouseRecipientRef?: string;
  WarehouseRecipient?: string;
  CityRecipient?: string;
  RecipientFullName?: string;
  RecipientFullNameEW?: string;
  PhoneRecipient?: string;
  RecipientContactPhone?: string;
  RedeliverySum?: string | number;
  AfterpaymentOnGoodsCost?: string | number;
  AnnouncedPrice?: string | number;
  Cost?: string | number;
  DocumentWeight?: string | number;
  Weight?: string | number;
  CargoDescriptionString?: string;
  Description?: string;
  PayerType?: string;
  ServiceType?: string;
  DocumentCost?: string | number;
}
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
interface SavedDocument {
  Ref: string;
  IntDocNumber: string;
  CostOnSite?: string | number;
  EstimatedDeliveryDate?: string;
}

/** The parcel goes by Nova Poshta, as the order says. */
const byNovaPoshta = (o: { deliveryProvider: string | null; deliveryMethod: string | null }) =>
  o.deliveryProvider === 'nova_poshta' || (!o.deliveryProvider && /нова пошта|новая почта|nova ?poshta/i.test(o.deliveryMethod ?? ''));
/** What went wrong with one order of many, in words for the person. */
const reason = (err: unknown) => (err instanceof HttpException ? err.message : 'Не вдалося, спробуйте ще раз');

export interface ManyResult {
  orderId: string;
  number?: string;
  error?: string;
}

/** Minor units -> "1399" or "1399.5", as Nova Poshta takes it. */
const uah = (minor: number) => String(minor / 100);
const placeOf = (w: NpWarehouse) => `${w.CityDescription}, ${w.Description}`;
const doorOf = (d: Door) => `${d.cityName.replace(/^м\. /, '').split(',')[0]}, ${d.streetName}, ${d.house}${d.flat ? `, кв. ${d.flat}` : ''}`;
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
      /** The buyer asked for a courier, so the form starts with the address. */
      courier: /кур.?єр|адресн/i.test(order.deliveryMethod ?? ''),
      declared: goods,
      cod: paysOnDelivery(order) ? goods : 0,
      /** Unless the sender has a text of their own. */
      contents: order.items[0]?.name.slice(0, 50).trim() || 'Товар',
    };
  }

  async price(organizationId: string, orderId: string, input: ParcelInput) {
    await this.order(organizationId, orderId);
    const sender = await this.senders.withKey(organizationId, input.senderId);
    const w = await this.destination(input);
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
    const w = await this.destination(input);
    const claim = await this.claim(auth, orderId, { ...shown(input), address: w.name, postSenderId: sender.id, senderName: sender.name });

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

  /**
   * Waybills for many orders at once, each filled in the way the form fills it, one after another. An order that needs
   * a person's look (a courier, no branch, an odd name) is left with the reason; the others go on.
   */
  async createMany(auth: AuthContext, orderIds: string[]) {
    const results: ManyResult[] = [];
    const warnings = new Set<string>();
    const senders = new Map<string, Sender>();
    for (const orderId of orderIds) {
      try {
        const made = await this.createFromDraft(auth, orderId, senders);
        if (made.warning) warnings.add(made.warning);
        results.push({ orderId, number: made.number });
      } catch (err) {
        results.push({ orderId, error: reason(err) });
      }
    }
    return { results, warnings: [...warnings] };
  }

  private async createFromDraft(auth: AuthContext, orderId: string, senders: Map<string, Sender>) {
    const order = await this.order(auth.organizationId, orderId);
    if (order.trackingNumber) throw new BadRequestException(`Уже є ТТН ${order.trackingNumber}`);
    if (!byNovaPoshta(order)) throw new BadRequestException('Не Нова Пошта: створіть ТТН у самому замовленні');
    this.assertNeeded(order);
    const d = await this.draft(auth.organizationId, orderId);
    if (d.courier) throw new BadRequestException('Кур’єром на адресу: створіть ТТН у самому замовленні');
    if (!d.warehouse) throw new BadRequestException('Маркетплейс не дав відділення: виберіть його в замовленні');
    if (d.lastName.trim().length < 2 || d.firstName.trim().length < 2 || d.phone.replace(/\D/g, '').length < 9) {
      throw new BadRequestException('Перевірте ім’я й телефон отримувача в замовленні');
    }
    if (d.declared < 100) throw new BadRequestException('Сума замовлення менша за 1 грн');
    let sender = senders.get(d.senderId);
    if (!sender) senders.set(d.senderId, (sender = await this.senders.withKey(auth.organizationId, d.senderId)));
    return this.create(auth, orderId, {
      senderId: sender.id,
      warehouseRef: d.warehouse.ref,
      senderPays: sender.senderPays,
      declared: d.declared,
      cod: d.cod,
      weightGrams: sender.weightGrams,
      lengthCm: sender.lengthCm,
      widthCm: sender.widthCm,
      heightCm: sender.heightCm,
      lastName: d.lastName,
      firstName: d.firstName,
      middleName: d.middleName,
      phone: d.phone,
      description: (sender.description || d.contents).slice(0, 100),
    });
  }

  /** Stickers of many orders in one file, in the order given; the ones that could not be had are named. */
  async labels(organizationId: string, orderIds: string[]) {
    const pdf = await PDFDocument.create();
    const skipped: string[] = [];
    for (const orderId of orderIds) {
      try {
        const one = await PDFDocument.load((await this.label(organizationId, orderId)).pdf);
        for (const page of await pdf.copyPages(one, one.getPageIndices())) pdf.addPage(page);
      } catch (err) {
        const order = await this.prisma.order.findFirst({ where: { id: orderId, organizationId }, select: { number: true } });
        if (order) skipped.push(order.number);
        if (!(err instanceof HttpException)) this.logger.warn(`Sticker of ${orderId} not added: ${(err as Error).message}`);
      }
    }
    if (!pdf.getPageCount()) throw new BadRequestException('Жодної наклейки не вдалося отримати. Відкрийте замовлення, щоб побачити причину.');
    return { pdf: Buffer.from(await pdf.save()), skipped };
  }

  /** The same waybill with other data; Nova Poshta allows it until the parcel is handed over. */
  async change(auth: AuthContext, orderId: string, input: WaybillInput) {
    const order = await this.order(auth.organizationId, orderId);
    const waybill = await this.prisma.waybill.findUnique({ where: { orderId } });
    if (!waybill || waybill.state !== 'CREATED' || !waybill.documentRef || waybill.number !== order.trackingNumber) throw new NotFoundException('Накладну не знайдено');
    if (!waybill.postSenderId) throw new BadRequestException('Відправника цієї ТТН уже прибрано з CRM. Змініть її в кабінеті Нової Пошти.');
    // Another account cannot change it, and Nova Poshta's docs do not say that a sum left out is taken off: the buyer
    // would pay twice. Both get a new waybill instead.
    if (input.senderId !== waybill.postSenderId || (waybill.cod > 0 && input.cod === 0)) return this.replace(auth, orderId, waybill.number ?? '', input);
    const sender = await this.senders.withKey(auth.organizationId, waybill.postSenderId);
    const w = await this.destination(input);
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
      await tx.waybill.update({ where: { id: waybill.id }, data: { ...shown(input), address: w.name, number, documentRef: saved.Ref, codFee: null, ...costOf(saved) } });
      if (number !== order.trackingNumber) await tx.order.update({ where: { id: orderId }, data: { trackingNumber: number } });
      await tx.orderEvent.create({ data: { orderId, userId: auth.userId, type: 'TRACKING_SET', data: { trackingNumber: number, provider: 'nova_poshta', source: 'change' } } });
      await this.audit.record(auth, { action: 'waybill.changed', entityType: 'Order', entityId: orderId, data: { number } }, tx);
    });
    await this.saveCodFee(waybill.id, sender, w, input);
    return { number, replaced: null, warning: number === order.trackingNumber ? null : await this.tellMarketplace(auth.organizationId, order, number) };
  }

  /** The old waybill goes first: if it cannot (the parcel is already handed over), nothing changes. */
  private async replace(auth: AuthContext, orderId: string, old: string, input: WaybillInput) {
    // What would stop the new one is checked while the old one is still there.
    const sender = await this.senders.withKey(auth.organizationId, input.senderId);
    if (!sender.senderRef || !sender.contactRef || !sender.contactPhone || !sender.cityRef || !sender.warehouseRef) {
      throw new BadRequestException(`Для відправника «${sender.name}» виберіть людину й відділення.`);
    }
    await this.destination(input);
    await this.remove(auth, orderId);
    try {
      return { ...(await this.create(auth, orderId, input)), replaced: old };
    } catch (err) {
      if (!(err instanceof HttpException)) throw err;
      const message = `Стару ТТН ${old} видалено, а нову створити не вдалося. ${err.message}`;
      throw err instanceof BadGatewayException ? new BadGatewayException(message) : new BadRequestException(message);
    }
  }

  /**
   * A waybill made elsewhere, e.g. in the marketplace's cabinet, found in one of the connected Nova Poshta accounts so
   * that it can be changed here. Nothing changes at Nova Poshta.
   */
  async adopt(auth: AuthContext, orderId: string) {
    const order = await this.order(auth.organizationId, orderId, true);
    const number = order.trackingNumber;
    if (!isNpNumber(number)) throw new BadRequestException('У замовленні немає ТТН Нової Пошти.');
    const existing = await this.prisma.waybill.findUnique({ where: { orderId } });
    if (existing?.state === 'CREATED' && existing.number === number && existing.documentRef) return { number };
    if (existing) throw new ConflictException(`У замовленні вже є інша ТТН, створена в CRM${existing.number ? ` (${existing.number})` : ''}. Видаліть її, перш ніж брати цю.`);
    const current = await this.senders.forShop(auth.organizationId, order.shopId);
    const accounts = await this.senders.withKeys(auth.organizationId, [current?.id]);
    if (!accounts.length) throw new BadRequestException('Спершу підключіть Нову Пошту.');
    let found: { sender: Sender; doc: FoundDocument } | null = null;
    for (const sender of accounts) {
      const doc = await this.find(sender, number, order.placedAt);
      if (doc) {
        found = { sender, doc };
        break;
      }
    }
    if (!found) {
      throw new BadRequestException('Цієї ТТН немає серед ТТН підключених кабінетів Нової Пошти. Мабуть, її створено в іншому кабінеті: додайте його ключ у «Налаштуваннях», і тоді її можна буде змінювати тут.');
    }
    const { sender, doc } = found;
    const status = Number(doc.StatusCode ?? 1);
    if (status === 2) throw new BadRequestException('Цю ТТН уже видалено в Новій Пошті.');
    if (status > 3) throw new BadRequestException('Посилку вже передано Новій Пошті, тому змінити ТТН не можна.');

    const person = recipientOf(order);
    const npName = (doc.RecipientFullNameEW || doc.RecipientFullName || '').trim();
    // "Іванов І." is no name to send again.
    const name = npName.split(/\s+/).length >= 2 && !npName.includes('.') ? splitName(npName) : person;
    const afterpay = toMinor(doc.AfterpaymentOnGoodsCost);
    const redelivery = toMinor(doc.RedeliverySum);
    const goods = Math.min(order.subtotal, order.total);
    const kg = Number(doc.DocumentWeight ?? doc.Weight);
    const toDoor = /Doors$/.test(doc.ServiceType ?? '');
    // Without it in the answer, the branch the buyer chose in the order.
    const warehouseRef = toDoor ? undefined : doc.WarehouseRecipientRef && UUID.test(doc.WarehouseRecipientRef) ? doc.WarehouseRecipientRef : (person.warehouseRef ?? undefined);
    const form: WaybillInput = {
      senderId: sender.id,
      ...(warehouseRef ? { warehouseRef } : {}),
      senderPays: doc.PayerType === 'Sender',
      declared: toMinor(doc.AnnouncedPrice ?? doc.Cost) || goods,
      cod: redelivery || afterpay,
      codMode: afterpay && !redelivery ? 'CONTROL' : 'TRANSFER',
      weightGrams: kg > 0 ? Math.min(30_000, Math.max(100, Math.round(kg * 1000))) : sender.weightGrams,
      lengthCm: sender.lengthCm,
      widthCm: sender.widthCm,
      heightCm: sender.heightCm,
      lastName: name.lastName,
      firstName: name.firstName,
      middleName: name.middleName,
      phone: normalizePhone(doc.PhoneRecipient ?? doc.RecipientContactPhone) ?? person.phone,
      description: (doc.CargoDescriptionString || doc.Description || order.items[0]?.name || 'Товар').slice(0, 100).trim(),
    };
    const address = doc.WarehouseRecipient ? [doc.CityRecipient, doc.WarehouseRecipient].filter(Boolean).join(', ') : (order.deliveryAddress ?? '—');
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.waybill.create({
          data: {
            organizationId: auth.organizationId,
            orderId,
            state: 'CREATED',
            carrier: 'nova_poshta',
            number,
            documentRef: doc.Ref,
            ...shown(form),
            address,
            postSenderId: sender.id,
            senderName: sender.name,
            deliveryCost: toMinor(doc.DocumentCost) || null,
            createdById: auth.userId,
          },
        });
        await this.audit.record(auth, { action: 'waybill.adopted', entityType: 'Order', entityId: orderId, data: { number } }, tx);
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException('Цю ТТН уже беруть у CRM. Оновіть сторінку.');
      throw err;
    }
    return { number };
  }

  /** Only the account's own list proves it is its waybill; the tracking adds what the list may lack. */
  private async find(sender: Sender, number: string, placedAt: Date): Promise<FoundDocument | null> {
    const day = 86_400_000;
    const from = new Date(Math.max(placedAt.getTime() - day, Date.now() - 90 * day));
    try {
      const list = await this.api.call<FoundDocument>(sender.apiKey, 'InternetDocument', 'getDocumentList', { DateTimeFrom: kyivDate(from), DateTimeTo: kyivDate(new Date(Date.now() + day)), GetFullList: '1' });
      const own = list.find((d) => String(d.IntDocNumber) === number);
      if (!own?.Ref) return null;
      const [tracked] = await this.api
        .call<FoundDocument>(sender.apiKey, 'TrackingDocument', 'getStatusDocuments', { Documents: [{ DocumentNumber: number, Phone: sender.contactPhone ?? '' }] })
        .catch(() => []);
      const details = Object.fromEntries(Object.entries(tracked ?? {}).filter(([, v]) => v !== '' && v !== null && v !== undefined));
      return { ...own, ...details, Ref: own.Ref };
    } catch (err) {
      // A key that stopped working is just not the account.
      if (err instanceof NovaPoshtaError && err.refused) return null;
      throw npFailure(err);
    }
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
  private async document(sender: Sender, w: Place, input: WaybillInput, orderNumber: string, step: { saving: boolean }, ref?: string): Promise<SavedDocument> {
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
    let address = w.warehouseRef;
    if (w.door) {
      const [saved] = await this.api.call<{ Ref: string }>(sender.apiKey, 'Address', 'save', { CounterpartyRef: recipient.Ref, StreetRef: w.door.streetRef, BuildingNumber: w.door.house, Flat: w.door.flat ?? '', Note: '' });
      if (!saved?.Ref) throw new NovaPoshtaError('Нова Пошта не прийняла адресу. Перевірте вулицю й будинок.', true);
      address = saved.Ref;
    }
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
        RecipientAddress: address,
        // So that the order can be found in the Nova Poshta cabinet too.
        InfoRegClientBarcodes: orderNumber,
        ...this.cod(input.codMode ?? sender.codMode, input.cod),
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
  private async saveCodFee(id: string, sender: Sender, w: Place, input: ParcelInput) {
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
    if (shop.writeLocked && !shop.pushTracking) return `Магазин «${shop.name}» закрито від змін, тому номер ТТН лишився тільки в CRM. Впишіть його в кабінеті маркетплейсу або дозвольте передавати номери ТТН у «Магазинах».`;
    try {
      await adapter.pushTracking(creds, order.externalId, number, 'nova_poshta');
      return null;
    } catch (err) {
      return `Маркетплейс не прийняв номер, впишіть його там самі. ${(err as Error).message}`;
    }
  }

  private cod(mode: CodMode, cod: number) {
    if (cod <= 0) return {};
    if (mode === 'CONTROL') return { AfterpaymentOnGoodsCost: uah(cod) };
    return { BackwardDeliveryData: [{ PayerType: 'Recipient', CargoType: 'Money', RedeliveryString: uah(cod) }] };
  }

  private parcel(sender: Sender, w: Place, p: ParcelInput) {
    const weight = String(p.weightGrams / 1000);
    return {
      CitySender: sender.cityRef,
      CityRecipient: w.cityRef,
      ServiceType: w.serviceType,
      CargoType: 'Parcel',
      SeatsAmount: '1',
      Weight: weight,
      Cost: uah(p.declared),
      OptionsSeat: [{ weight, volumetricLength: String(p.lengthCm), volumetricWidth: String(p.widthCm), volumetricHeight: String(p.heightCm) }],
    };
  }

  private async quote(sender: Sender, w: Place, p: ParcelInput) {
    const transfer = p.cod > 0 && (p.codMode ?? sender.codMode) === 'TRANSFER';
    const [q] = await this.api.call<{ Cost?: number | string; CostRedelivery?: number | string }>(sender.apiKey, 'InternetDocument', 'getDocumentPrice', {
      ...this.parcel(sender, w, p),
      ...(transfer ? { RedeliveryCalculate: { CargoType: 'Money', Amount: uah(p.cod) } } : {}),
    });
    return { delivery: q?.Cost == null ? null : toMinor(Number(q.Cost)), codFee: transfer && q?.CostRedelivery ? toMinor(Number(q.CostRedelivery)) : null };
  }

  private async destination(p: { warehouseRef?: string; door?: Door }): Promise<Place> {
    if (p.door) return { cityRef: p.door.cityRef, serviceType: 'WarehouseDoors', name: doorOf(p.door), door: p.door };
    const w = p.warehouseRef ? await this.senders.warehouse(p.warehouseRef) : null;
    if (!w) throw new BadRequestException('Нова Пошта не знає такого відділення. Виберіть інше.');
    return { cityRef: w.CityRef, serviceType: w.CategoryOfWarehouse === 'Postomat' ? 'WarehousePostomat' : 'WarehouseWarehouse', name: placeOf(w), warehouseRef: w.Ref };
  }

  private async order(organizationId: string, id: string, withRaw = false) {
    const order = await this.prisma.order.findFirst({ where: { id, organizationId }, omit: { raw: !withRaw }, include: { items: { orderBy: { id: 'asc' }, select: { name: true } } } });
    if (!order) throw new NotFoundException('Order not found');
    return order;
  }
}
