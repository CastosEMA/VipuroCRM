import { BadGatewayException, BadRequestException, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { normalizePhone } from '../common/phone.js';
import { CryptoService } from '../crypto/crypto.service.js';
import { PrismaService } from '../database/prisma.service.js';
import type { CodMode } from '../generated/prisma/enums.js';
import { NovaPoshtaApi, NovaPoshtaError, type NpWarehouse } from './nova-poshta.api.js';

export interface PostSettings {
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

@Injectable()
export class PostAccountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly api: NovaPoshtaApi,
    private readonly audit: AuditService,
  ) {}

  async get(organizationId: string) {
    const account = await this.prisma.postAccount.findUnique({ where: { organizationId }, omit: { apiKeyEncrypted: true, organizationId: true } });
    if (!account) return { connected: false as const, ready: false };
    return { connected: true as const, ready: Boolean(account.contactRef && account.contactPhone && account.warehouseRef), ...account };
  }

  /** For our own requests only. */
  async withKey(organizationId: string) {
    const account = await this.prisma.postAccount.findUnique({ where: { organizationId } });
    if (!account) throw new BadRequestException('Спершу підключіть Нову Пошту в «Налаштуваннях».');
    return { ...account, apiKey: this.crypto.decrypt(account.apiKeyEncrypted) };
  }

  async connect(auth: AuthContext, apiKey: string) {
    const senders = await this.senders(apiKey);
    const sender = senders[0];
    if (!sender) throw new BadRequestException('У цьому кабінеті Нової Пошти немає відправника.');
    const contact = sender.contacts[0];
    const before = await this.prisma.postAccount.findUnique({ where: { organizationId: auth.organizationId }, select: { senderRef: true, contactRef: true } });
    // A fresh key of the same account keeps the chosen sender.
    const same = senders.some((s) => s.ref === before?.senderRef && s.contacts.some((c) => c.ref === before.contactRef));
    const data = {
      apiKeyEncrypted: this.crypto.encrypt(apiKey),
      ...(same ? {} : { senderRef: sender.ref, senderName: sender.name, contactRef: contact?.ref ?? null, contactName: contact?.name ?? null, contactPhone: contact?.phone ?? null }),
    };
    await this.prisma.postAccount.upsert({ where: { organizationId: auth.organizationId }, create: { organizationId: auth.organizationId, ...data }, update: data });
    await this.audit.record(auth, { action: 'post.connected', entityType: 'PostAccount', entityId: auth.organizationId });
    return this.get(auth.organizationId);
  }

  async listSenders(organizationId: string) {
    return this.senders((await this.withKey(organizationId)).apiKey);
  }

  async update(auth: AuthContext, input: PostSettings) {
    const { senderRef, contactRef, warehouseRef, ...plain } = input;
    const account = await this.withKey(auth.organizationId);
    const data: Record<string, unknown> = { ...plain };
    if (contactRef !== undefined) {
      const sender = (await this.senders(account.apiKey)).find((s) => s.ref === (senderRef ?? account.senderRef));
      const contact = sender?.contacts.find((c) => c.ref === contactRef);
      if (!sender || !contact) throw new BadRequestException('Такого відправника немає у вашому кабінеті Нової Пошти.');
      Object.assign(data, { senderRef: sender.ref, senderName: sender.name, contactRef: contact.ref, contactName: contact.name, contactPhone: contact.phone });
    }
    if (warehouseRef !== undefined) {
      const w = await this.warehouse(warehouseRef);
      if (!w) throw new BadRequestException('Нова Пошта не знає такого відділення.');
      Object.assign(data, { cityRef: w.CityRef, cityName: w.CityDescription, warehouseRef: w.Ref, warehouseName: w.Description });
    }
    await this.prisma.postAccount.update({ where: { organizationId: auth.organizationId }, data });
    await this.audit.record(auth, { action: 'post.updated', entityType: 'PostAccount', entityId: auth.organizationId });
    return this.get(auth.organizationId);
  }

  async disconnect(auth: AuthContext) {
    const { count } = await this.prisma.postAccount.deleteMany({ where: { organizationId: auth.organizationId } });
    if (count) await this.audit.record(auth, { action: 'post.disconnected', entityType: 'PostAccount', entityId: auth.organizationId });
  }

  // ── Directories, public ──
  async cities(q: string) {
    const [found] = await this.read<{ Addresses?: { Present: string; DeliveryCity: string; Warehouses: number }[] }>('Address', 'searchSettlements', { CityName: q, Limit: '20', Page: '1' });
    return (found?.Addresses ?? []).filter((a) => a.DeliveryCity && Number(a.Warehouses) > 0).map((a) => ({ ref: a.DeliveryCity, name: a.Present }));
  }

  async warehouses(cityRef: string, q: string) {
    const digits = q.match(/^№?\s*(\d+)$/)?.[1];
    const rows = await this.read<NpWarehouse>('Address', 'getWarehouses', { CityRef: cityRef, ...(digits ? { WarehouseId: digits } : q ? { FindByString: q } : {}), Limit: '50', Page: '1', Language: 'UA' });
    return rows.map((w) => ({ ref: w.Ref, name: w.Description }));
  }

  async warehouse(ref: string): Promise<NpWarehouse | null> {
    return (await this.read<NpWarehouse>('Address', 'getWarehouses', { Ref: ref, Language: 'UA' }))[0] ?? null;
  }

  private async read<T>(model: string, method: string, props: object) {
    try {
      return await this.api.call<T>('', model, method, props);
    } catch (err) {
      throw npFailure(err);
    }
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
