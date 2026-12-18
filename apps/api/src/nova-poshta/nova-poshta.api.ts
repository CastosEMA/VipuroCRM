import { Injectable } from '@nestjs/common';

const ENDPOINT = 'https://api.novaposhta.ua/v2.0/json/';
const READ_MS = 20_000;
/** A waybill saved after our timeout still exists, so a write gets much longer. */
const WRITE_MS = 60_000;

export class NovaPoshtaError extends Error {
  constructor(
    message: string,
    /** Nova Poshta answered "no": nothing was made. Otherwise a write is in doubt. */
    readonly refused: boolean,
  ) {
    super(message);
    this.name = 'NovaPoshtaError';
  }
}

export interface NpWarehouse {
  Ref: string;
  Number: string;
  Description: string;
  CityRef: string;
  CityDescription: string;
  /** "Branch", "Postomat", "Store", … */
  CategoryOfWarehouse?: string;
}

export interface NpStatus {
  Number: string;
  StatusCode: string;
  Status: string;
  RecipientDateTime?: string;
  /** Delivery price in hryvnias, "75.7". */
  DocumentCost?: string;
  /** What was made from this parcel: "RedeliveryGM" the cash on delivery sent back, "CargoReturn" the parcel itself. */
  LastCreatedOnTheBasisDocumentType?: string;
  LastCreatedOnTheBasisNumber?: string;
  LastCreatedOnTheBasisDateTime?: string;
  /** The cash on delivery and the fee for sending it, hryvnias. */
  LastAmountTransferGM?: string | number;
  LastAmountReceivedCommissionGM?: string | number;
  /** When it reached the branch it waits in. */
  ActualDeliveryDate?: string;
  WarehouseRecipient?: string;
  TrackingUpdateDate?: string;
}

/**
 * Nova Poshta API 2.0. Directories, prices and parcel statuses are public and work without a key.
 * The key is part of the request, so errors never carry the original one.
 */
@Injectable()
export class NovaPoshtaApi {
  async call<T>(apiKey: string, modelName: string, calledMethod: string, methodProperties: object = {}, opts: { write?: boolean } = {}): Promise<T[]> {
    let data: { success: boolean; data?: T[]; errors?: unknown[] };
    let status = 0;
    try {
      const res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey, modelName, calledMethod, methodProperties, language: 'uk' }),
        signal: AbortSignal.timeout(opts.write ? WRITE_MS : READ_MS),
      });
      status = res.status;
      data = (await res.json()) as typeof data;
    } catch (err) {
      throw new NovaPoshtaError(`Нова Пошта не відповіла (${status || (err as Error).name}). Спробуйте за хвилину.`, false);
    }
    if (!data.success) throw new NovaPoshtaError(explain(Object.values(data.errors ?? []).map(String).filter(Boolean)), status < 500);
    return data.data ?? [];
  }

  /** The 100×100 mm sticker. The address contains the key: it must never reach a browser, a log or an error. */
  async label(apiKey: string, number: string): Promise<Buffer> {
    let body: Buffer;
    try {
      const res = await fetch(`https://my.novaposhta.ua/orders/printMarking100x100/orders[]/${encodeURIComponent(number)}/type/pdf/apiKey/${encodeURIComponent(apiKey)}/zebra`, {
        signal: AbortSignal.timeout(WRITE_MS),
      });
      body = Buffer.from(await res.arrayBuffer());
    } catch {
      throw new NovaPoshtaError('Нова Пошта не віддала наклейку. Спробуйте за хвилину.', false);
    }
    if (!body.subarray(0, 1024).includes('%PDF-')) {
      throw new NovaPoshtaError('Нова Пошта не дала наклейку для цієї ТТН. Найчастіше це означає, що її створено в іншому кабінеті Нової Пошти.', true);
    }
    return body;
  }
}

function explain(errors: string[]) {
  const text = errors.join('; ');
  // Also what it answers to a key it has never seen.
  if (/API key expired/i.test(text)) return 'Ключ Нової Пошти невірний або його термін дії закінчився. Скопіюйте його ще раз або створіть новий у кабінеті Нової Пошти.';
  if (/User is undefined|API key|API auth/i.test(text)) return 'Нова Пошта не приймає цей ключ. Перевірте його в «Налаштуваннях».';
  return `Нова Пошта відповіла: ${text || 'без пояснень'}`;
}
