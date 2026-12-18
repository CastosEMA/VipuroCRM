import { BadGatewayException, BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { normalizePhone } from '../common/phone.js';
import { CryptoService } from '../crypto/crypto.service.js';
import { PrismaService } from '../database/prisma.service.js';
import type { CodMode } from '../generated/prisma/enums.js';
import { MarketplaceError } from '../marketplaces/marketplace.types.js';
import { ShopCredentialsService } from '../shops/shop-credentials.service.js';
import { NovaPoshtaApi, NovaPoshtaError, type NpWarehouse } from './nova-poshta.api.js';

export interface SenderSettings {
  name?: string;
  /** Only ever `true`: there is always one common sender. */
  isDefault?: true;
  senderRef?: string;
  contactRef?: string;
  warehouseRef?: string;
  codMode?: CodMode;
  senderPays?: boolean;
  weightGrams?: number;
  lengthCm?: number;
  widthCm?: number;
  heightCm?: number;
  description?: string | null;
}

interface Counterparty {
  Ref: string;
  Description: string;
  CounterpartyFullName?: string;
}
interface Contact {
  Ref: string;
  Description: string;
  Phones: string;
}

export const npFailure = (err: unknown) =>
  err instanceof NovaPoshtaError ? (err.refused ? new BadRequestException(err.message) : new BadGatewayException(err.message)) : (err as Error);

const HIDDEN = { apiKeyEncrypted: true, organizationId: true } as const;
const ready = (s: { contactRef: string | null; contactPhone: string | null; warehouseRef: string | null }) => Boolean(s.contactRef && s.contactPhone && s.warehouseRef);

/**
 * Who parcels are sent from: a Nova Poshta key, a person and a branch. A seller may have several: one per legal
 * entity, or one per supplier for dropshipping. A shop uses its own one or the common one.
 */
@Injectable()
export class PostSendersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly api: NovaPoshtaApi,
    private readonly audit: AuditService,
    private readonly shops: ShopCredentialsService,
  ) {}

  async list(organizationId: string) {
    const senders = await this.prisma.postSender.findMany({ where: { organizationId }, omit: HIDDEN, orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }] });
    return senders.map((s) => ({ ...s, ready: ready(s) }));
  }

  /** The shop's own sender, or the common one. */
  async forShop(organizationId: string, shopId: string) {
    const shop = await this.prisma.shop.findFirst({ where: { id: shopId, organizationId }, select: { postSenderId: true } });
    const senders = await this.prisma.postSender.findMany({ where: { organizationId }, select: { id: true, isDefault: true } });
    return senders.find((s) => s.id === shop?.postSenderId) ?? senders.find((s) => s.isDefault) ?? null;
  }

  /** For our own requests only. */
  async withKey(organizationId: string, id: string) {
    const sender = await this.prisma.postSender.findFirst({ where: { id, organizationId } });
    if (!sender) throw new NotFoundException('Такого відправника вже немає. Виберіть іншого.');
    return { ...sender, apiKey: this.crypto.decrypt(sender.apiKeyEncrypted) };
  }

  /** Every different key there is, the given senders' ones first. */
  async keys(organizationId: string, first: (string | null | undefined)[]) {
    const all = await this.prisma.postSender.findMany({ where: { organizationId }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }] });
    const sorted = [...first.flatMap((id) => all.filter((s) => s.id === id)), ...all];
    return [...new Set(sorted.map((s) => this.crypto.decrypt(s.apiKeyEncrypted)))];
  }

  /** Every sender with its key, the given ones first; one per key. */
  async withKeys(organizationId: string, first: (string | null | undefined)[]) {
    const all = await this.prisma.postSender.findMany({ where: { organizationId }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }] });
    const sorted = [...first.flatMap((id) => all.filter((s) => s.id === id)), ...all];
    const seen = new Set<string>();
    return sorted.flatMap((s) => {
      const apiKey = this.crypto.decrypt(s.apiKeyEncrypted);
      if (seen.has(apiKey)) return [];
      seen.add(apiKey);
      return [{ ...s, apiKey }];
    });
  }

  /** With a new key, or with the key of a sender already here (the same account, another branch). */
  async create(auth: AuthContext, input: { apiKey?: string; keyOf?: string; name?: string }) {
    const { organizationId } = auth;
    const apiKey = input.apiKey ?? (await this.withKey(organizationId, input.keyOf ?? '')).apiKey;
    const person = await this.firstPerson(apiKey);
    const created = await this.prisma.$transaction(async (tx) => {
      // Two first senders at once must not both become the common one.
      await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId}::uuid FOR UPDATE`;
      const isDefault = !(await tx.postSender.count({ where: { organizationId } }));
      return tx.postSender.create({ data: { organizationId, apiKeyEncrypted: this.crypto.encrypt(apiKey), ...person, name: input.name || person.contactName || person.senderName, isDefault } });
    });
    await this.audit.record(auth, { action: 'post.connected', entityType: 'PostSender', entityId: created.id, data: { name: created.name } });
    return this.get(organizationId, created.id);
  }

  /** The key, the person and the branch the seller has already set up in the marketplace's cabinet. Only reads there. */
  async createFromShop(auth: AuthContext, shopId: string) {
    const { organizationId } = auth;
    const { shop, adapter, creds } = await this.shops.forShop(organizationId, shopId);
    if (!adapter.post) throw new BadRequestException('Цей маркетплейс не віддає ключ Нової Пошти. Вставте його самі.');
    const found = await adapter.post.novaPoshta(creds).catch((err: unknown) => {
      throw err instanceof MarketplaceError ? new BadGatewayException(err.message) : err;
    });
    if (!found) throw new BadRequestException(`У кабінеті магазину «${shop.name}» немає ключа Нової Пошти. Вставте його самі.`);
    const all = await this.prisma.postSender.findMany({ where: { organizationId } });
    const same = all.find((s) => this.crypto.decrypt(s.apiKeyEncrypted) === found.apiKey && (!found.warehouseRef || s.warehouseRef === found.warehouseRef));
    if (same) return this.get(organizationId, same.id);

    const { id } = await this.create(auth, { apiKey: found.apiKey });
    const parts: SenderSettings[] = [
      {
        ...(found.weightGrams && found.weightGrams >= 100 && found.weightGrams <= 30_000 ? { weightGrams: found.weightGrams } : {}),
        ...(found.contents ? { description: found.contents } : {}),
        ...(found.paymentControl ? { codMode: 'CONTROL' as const } : {}),
      },
      found.contactRef ? { ...(found.senderRef ? { senderRef: found.senderRef } : {}), contactRef: found.contactRef } : {},
      found.warehouseRef ? { warehouseRef: found.warehouseRef } : {},
    ];
    // The key is the main thing: what is out of date there is chosen by hand in the next step.
    for (const part of parts) if (Object.keys(part).length) await this.update(auth, id, part).catch(() => undefined);
    return this.get(organizationId, id);
  }

  /** Senders of the same account share the key, so all of them get the new one. */
  async replaceKey(auth: AuthContext, id: string, apiKey: string) {
    const old = await this.withKey(auth.organizationId, id);
    const people = await this.senders(apiKey);
    const all = await this.prisma.postSender.findMany({ where: { organizationId: auth.organizationId } });
    const person = await this.firstPerson(apiKey, people);
    for (const s of all.filter((x) => x.id === id || this.crypto.decrypt(x.apiKeyEncrypted) === old.apiKey)) {
      const known = people.some((p) => p.ref === s.senderRef && p.contacts.some((c) => c.ref === s.contactRef));
      await this.prisma.postSender.update({ where: { id: s.id }, data: { apiKeyEncrypted: this.crypto.encrypt(apiKey), ...(known ? {} : person) } });
    }
    await this.audit.record(auth, { action: 'post.updated', entityType: 'PostSender', entityId: id, data: { name: old.name, keyChanged: true } });
    return this.get(auth.organizationId, id);
  }

  async people(organizationId: string, id: string) {
    return this.senders((await this.withKey(organizationId, id)).apiKey);
  }

  async update(auth: AuthContext, id: string, input: SenderSettings) {
    const { senderRef, contactRef, warehouseRef, isDefault, ...plain } = input;
    const sender = await this.withKey(auth.organizationId, id);
    const data: Record<string, unknown> = { ...plain };
    if (contactRef !== undefined) {
      const found = (await this.senders(sender.apiKey)).find((s) => s.ref === (senderRef ?? sender.senderRef));
      const contact = found?.contacts.find((c) => c.ref === contactRef);
      if (!found || !contact) throw new BadRequestException('Такого відправника немає у цьому кабінеті Нової Пошти.');
      Object.assign(data, { senderRef: found.ref, senderName: found.name, contactRef: contact.ref, contactName: contact.name, contactPhone: contact.phone });
    }
    if (warehouseRef !== undefined) {
      const w = await this.warehouse(warehouseRef);
      if (!w) throw new BadRequestException('Нова Пошта не знає такого відділення.');
      Object.assign(data, { cityRef: w.CityRef, cityName: w.CityDescription, warehouseRef: w.Ref, warehouseName: w.Description });
    }
    await this.prisma.$transaction([
      ...(isDefault ? [this.prisma.postSender.updateMany({ where: { organizationId: auth.organizationId }, data: { isDefault: false } })] : []),
      this.prisma.postSender.update({ where: { id }, data: { ...data, ...(isDefault ? { isDefault } : {}) } }),
    ]);
    await this.audit.record(auth, { action: 'post.updated', entityType: 'PostSender', entityId: id, data: { name: plain.name ?? sender.name } });
    return this.get(auth.organizationId, id);
  }

  /** Shops that used it go back to the common one. */
  async remove(auth: AuthContext, id: string) {
    const sender = await this.withKey(auth.organizationId, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.postSender.delete({ where: { id } });
      const next = sender.isDefault && (await tx.postSender.findFirst({ where: { organizationId: auth.organizationId }, orderBy: { createdAt: 'asc' }, select: { id: true } }));
      if (next) await tx.postSender.update({ where: { id: next.id }, data: { isDefault: true } });
    });
    await this.audit.record(auth, { action: 'post.disconnected', entityType: 'PostSender', entityId: id, data: { name: sender.name } });
  }

  // ── Directories, public ──
  /** Towns with a branch; for a courier, any town Nova Poshta delivers to. */
  async cities(q: string, door = false) {
    const [found] = await this.read<{ Addresses?: { Present: string; DeliveryCity: string; Warehouses: number }[] }>('Address', 'searchSettlements', { CityName: q, Limit: '20', Page: '1' });
    return (found?.Addresses ?? []).filter((a) => a.DeliveryCity && (door || Number(a.Warehouses) > 0)).map((a) => ({ ref: a.DeliveryCity, name: a.Present }));
  }

  async warehouses(cityRef: string, q: string) {
    const digits = q.match(/^№?\s*(\d+)$/)?.[1];
    const rows = await this.read<NpWarehouse>('Address', 'getWarehouses', { CityRef: cityRef, ...(digits ? { WarehouseId: digits } : q ? { FindByString: q } : {}), Limit: '50', Page: '1', Language: 'UA' });
    return rows.map((w) => ({ ref: w.Ref, name: w.Description }));
  }

  /** Streets of a town, for a parcel brought to the door. */
  async streets(cityRef: string, q: string) {
    const rows = await this.read<{ Ref: string; Description: string; StreetsType?: string }>('Address', 'getStreet', { CityRef: cityRef, FindByString: q, Page: '1', Limit: '30' });
    return rows.map((r) => ({ ref: r.Ref, name: [r.StreetsType, r.Description?.trim()].filter(Boolean).join(' ') }));
  }

  async warehouse(ref: string): Promise<NpWarehouse | null> {
    return (await this.read<NpWarehouse>('Address', 'getWarehouses', { Ref: ref, Language: 'UA' }))[0] ?? null;
  }

  private async get(organizationId: string, id: string) {
    const s = await this.prisma.postSender.findFirstOrThrow({ where: { id, organizationId }, omit: HIDDEN });
    return { ...s, ready: ready(s) };
  }

  private async read<T>(model: string, method: string, props: object) {
    try {
      return await this.api.call<T>('', model, method, props);
    } catch (err) {
      throw npFailure(err);
    }
  }

  private async firstPerson(apiKey: string, people?: Awaited<ReturnType<PostSendersService['senders']>>) {
    const sender = (people ?? (await this.senders(apiKey)))[0];
    if (!sender) throw new BadRequestException('У цьому кабінеті Нової Пошти немає відправника.');
    const contact = sender.contacts[0];
    return { senderRef: sender.ref, senderName: sender.name, contactRef: contact?.ref ?? null, contactName: contact?.name ?? null, contactPhone: contact?.phone ?? null };
  }

  private async senders(apiKey: string) {
    try {
      const list = await this.api.call<Counterparty>(apiKey, 'Counterparty', 'getCounterparties', { CounterpartyProperty: 'Sender', Page: '1' });
      return await Promise.all(
        list.map(async (c) => ({
          ref: c.Ref,
          name: c.CounterpartyFullName || c.Description,
          contacts: (await this.api.call<Contact>(apiKey, 'Counterparty', 'getCounterpartyContactPersons', { Ref: c.Ref, Page: '1' })).map((p) => ({ ref: p.Ref, name: p.Description, phone: normalizePhone(p.Phones) ?? '' })),
        })),
      );
    } catch (err) {
      throw npFailure(err);
    }
  }
}
