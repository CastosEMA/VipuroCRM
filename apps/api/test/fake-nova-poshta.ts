import { PDFDocument } from 'pdf-lib';
import { NovaPoshtaApi, NovaPoshtaError, type NpStatus } from '../src/nova-poshta/nova-poshta.api.js';

export const BRANCH = '1496924b-b359-11e4-a77a-005056887b8d';
export const LOCKER = '7d855539-4614-11ec-8329-b8830365bd14';
const CITY = 'db5c88f0-391c-11dd-90d9-001a92567626';

/** Nova Poshta without HTTP; answers have the shape of the real ones. */
export class FakeNovaPoshtaApi extends NovaPoshtaApi {
  calls: { key: string; method: string; props: Record<string, any> }[] = [];
  statuses: NpStatus[] = [];
  /** What the next save of a waybill runs into. */
  saveError: Error | null = null;
  /** The only key whose account has the parcel; empty = any. */
  labelKey = '';
  /** The account's own waybills, as its list gives them. */
  documents: Record<string, unknown>[] = [];

  of = (method: string) => this.calls.filter((c) => c.method === method);

  override async call<T>(key: string, model: string, called: string, props: Record<string, any> = {}): Promise<T[]> {
    const method = `${model}.${called}`;
    this.calls.push({ key, method, props });
    return this.answer(key, method, props) as T[];
  }

  private answer(key: string, method: string, props: Record<string, any>): unknown[] {
    switch (method) {
      case 'Counterparty.getCounterparties':
        if (key.startsWith('bad')) throw new NovaPoshtaError('Нова Пошта не приймає цей ключ.', true);
        return [{ Ref: 'sender-1', Description: 'Приватна особа' }];
      case 'Counterparty.getCounterpartyContactPersons':
        return [{ Ref: 'contact-1', Description: 'Продавець Тест', Phones: '380500000001' }];
      case 'Counterparty.save':
        return [{ Ref: 'recipient-1', ContactPerson: { data: [{ Ref: 'person-1' }] } }];
      case 'Address.getWarehouses':
        return [BRANCH, LOCKER]
          .filter((r) => !props.Ref || r === props.Ref)
          .map((Ref) => ({ Ref, Number: '77', Description: Ref === BRANCH ? 'Відділення №77' : 'Поштомат №5001', CityRef: CITY, CityDescription: 'Дніпро', CategoryOfWarehouse: Ref === BRANCH ? 'Branch' : 'Postomat' }));
      case 'InternetDocument.getDocumentPrice':
        return [{ Cost: 97, CostRedelivery: props.RedeliveryCalculate ? 47.980000000000004 : '' }];
      case 'InternetDocument.save': {
        const err = this.saveError;
        this.saveError = null;
        if (err) throw err;
        return [{ Ref: 'doc-1', IntDocNumber: `2045160000${String(1000 + this.of(method).length)}`, CostOnSite: 107, EstimatedDeliveryDate: '16.12.2026' }];
      }
      case 'InternetDocument.update':
        return [{ Ref: props.Ref, IntDocNumber: this.documents.find((d) => d.Ref === props.Ref)?.IntDocNumber ?? `2045160000${String(1000 + this.of('InternetDocument.save').length)}`, CostOnSite: 120, EstimatedDeliveryDate: '17.12.2026' }];
      case 'InternetDocument.delete':
        return [{ Ref: 'doc-1' }];
      case 'Address.save':
        return [{ Ref: 'address-1' }];
      case 'Address.getStreet':
        return [{ Ref: 'c0a1b2c3-0000-4000-8000-000000000001', Description: 'Тестова', StreetsType: 'вул.' }];
      case 'InternetDocument.getDocumentList':
        return this.documents;
      case 'TrackingDocument.getStatusDocuments':
        return this.statuses;
    }
    throw new Error(`Unexpected call ${method}`);
  }

  override async label(key: string, number: string) {
    this.calls.push({ key, method: 'label', props: { number } });
    if (this.labelKey && key !== this.labelKey) throw new NovaPoshtaError('чужа ТТН', true);
    // A real one-page file, so that several can be put together.
    const pdf = await PDFDocument.create();
    pdf.addPage([283, 283]);
    pdf.setTitle(number);
    return Buffer.from(await pdf.save());
  }
}
