/**
 * Demo organization for local development: `pnpm demo` (API must NOT need to be running).
 * Pushes realistic Prom payloads through the real ingest pipeline (mapping, customers, stock).
 * Login: demo@vipuro.local / demo-password-123
 */
import '../src/config/load-env.js';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import { validateEnv } from '../src/config/env.js';
import { CryptoService } from '../src/crypto/crypto.service.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { mapPromOrder, mapPromProduct, mapPromRoom } from '../src/marketplaces/prom/prom.mapper.js';
import { mapRozetkaGoods, mapRozetkaOrder } from '../src/marketplaces/rozetka/rozetka.mapper.js';
import type { PromChatMessage, PromOrder } from '../src/marketplaces/prom/prom.types.js';
import { ConversationIngestService } from '../src/sync/conversation-ingest.service.js';
import { ListingIngestService } from '../src/sync/listing-ingest.service.js';
import { OrderIngestService } from '../src/sync/order-ingest.service.js';

const EMAIL = 'demo@vipuro.local';
const env = validateEnv({ ...process.env, SYNC_WORKERS_ENABLED: 'false', QUEUE_DRIVER: 'inline' });
const app = await NestFactory.createApplicationContext(AppModule.forRoot(env), { logger: ['error', 'warn'] });
const prisma = app.get(PrismaService);
const crypto = app.get(CryptoService);

const old = await prisma.user.findUnique({ where: { email: EMAIL }, include: { memberships: true } });
if (old) {
  for (const m of old.memberships) await prisma.organization.delete({ where: { id: m.organizationId } });
  await prisma.user.delete({ where: { id: old.id } });
}

// The service owner: sees every user at /admin and can sign in as them. Same password as the demo user.
if (!(await prisma.user.findUnique({ where: { email: 'admin@vipuro.local' } }))) {
  await prisma.user.create({
    data: {
      email: 'admin@vipuro.local', name: 'Адмін', isPlatformAdmin: true, passwordHash: await AuthService.hashPassword('demo-password-123'),
      memberships: { create: { role: 'OWNER', organization: { create: { name: 'Vipuro Admin', slug: 'vipuro-admin' } } } },
    },
  });
}
const user = await prisma.user.create({ data: { email: EMAIL, name: 'Юрій', passwordHash: await AuthService.hashPassword('demo-password-123') } });
const org = await prisma.organization.create({ data: { name: 'Vipuro Store', slug: `vipuro-demo-${Date.now()}` } });
await prisma.membership.create({ data: { userId: user.id, organizationId: org.id, role: 'OWNER' } });

const mkShop = (name: string, marketplace: 'PROM' | 'ROZETKA' = 'PROM') =>
  prisma.shop.create({
    data: { organizationId: org.id, marketplace, name, syncEnabled: false, credentialsEncrypted: crypto.encryptJson({ apiToken: 'demo-token-not-real-0000000' }) },
  });
const shops = [await mkShop('Prom: Аксесуари'), await mkShop('Prom: Електроніка')];
const rozetka = await mkShop('Rozetka', 'ROZETKA');

const catalog = [
  { sku: 'CASE-IP15-BLK', name: 'Чохол iPhone 15 чорний', price: 39900, cost: 12000, stock: 80 },
  { sku: 'GLASS-IP15', name: 'Захисне скло iPhone 15', price: 24900, cost: 6000, stock: 60 },
  { sku: 'CHG-65W-GAN', name: 'Зарядка GaN 65W', price: 119900, cost: 72000, stock: 40 },
  { sku: 'CBL-USBC-2M', name: 'Кабель USB-C 2 м', price: 29900, cost: 9000, stock: 50 },
  { sku: 'PB-20K', name: 'Павербанк 20000 mAh', price: 149900, cost: 98000, stock: 25 },
];
for (const p of catalog) {
  const product = await prisma.product.create({ data: { organizationId: org.id, sku: p.sku, name: p.name, price: p.price, cost: p.cost, stockOnHand: p.stock } });
  if (p.stock) await prisma.stockMovement.create({ data: { organizationId: org.id, productId: product.id, reason: 'RECEIPT', deltaOnHand: p.stock, note: 'Демо' } });
}

// The same goods on the marketplaces. On Rozetka titles, articles and packs differ, so they wait in "Зв'язати товари".
const listings = app.get(ListingIngestService);
for (const [i, p] of catalog.entries()) {
  await listings.ingest(
    { id: shops[i % 2]!.id, organizationId: org.id },
    { externalId: String(900 + i), externalSku: p.sku, title: p.name, price: p.price, currency: 'UAH', quantity: p.stock, status: 'ACTIVE', externalStatus: 'on_display', url: null, imageUrl: null },
  );
}
const onRozetka = [
  { id: 344000001, name: 'Чехол для Apple iPhone 15 черный матовый', article: 'A-1001', price: 449, commission: 20, stock: 80 },
  { id: 344000002, name: 'Захисне скло для iPhone 15, набір 3 шт', article: 'A-1002', price: 599, commission: 20, stock: 60 },
  { id: 344000003, name: 'Зарядка швидка GaN 65 Вт біла', article: 'ROZ-CHG-65W-GAN', price: 1199, commission: 12, stock: 40 },
  { id: 344000004, name: 'Кабель Type-C (USB-C) 2 м, 100 Вт', article: 'A-1004', price: 299, commission: 18, stock: 50 },
  { id: 344000005, name: 'Тримач для телефону в авто', article: 'A-1005', price: 349, commission: 18, stock: 12 },
];
for (const g of onRozetka) {
  const listing = mapRozetkaGoods({
    rz_item_id: g.id, price_offer_id: g.article, item_id: g.id, name: g.name, url: null, article: g.article, price: g.price, commission_percent: g.commission,
    photo_preview: null, rz_sell_status: 3, available: 1, upload_status_title: 'Активний', stock_quantity: g.stock,
  });
  await listings.ingest({ id: rozetka.id, organizationId: org.id }, listing!);
}

// One pair of socks, two sizes, told differently on each marketplace.
const svg = (color: string) => `https://placehold.co/300x300/${color}/fff/png`;
const socks = [
  { sku: 'SOCK-39', size: '39–42', stock: 34 },
  { sku: 'SOCK-43', size: '43–46', stock: 2 },
];
for (const [i, s] of socks.entries()) {
  await prisma.product.create({
    data: { organizationId: org.id, sku: s.sku, name: `Шкарпетки теплі ${s.size}`, price: 12900, cost: 4500, stockOnHand: s.stock, description: 'Теплі зимові шкарпетки.\nСклад: бавовна 80%, поліамід 17%, еластан 3%.' },
  });
  await listings.ingest(
    { id: shops[0]!.id, organizationId: org.id },
    mapPromProduct({
      id: 950 + i, external_id: s.sku, sku: s.sku, name: `Шкарпетки чоловічі теплі зимові ${s.size}`, name_multilang: { uk: `Шкарпетки чоловічі теплі зимові ${s.size} махрові високі`, ru: `Носки мужские теплые зимние ${s.size}` },
      description_multilang: { uk: '<h2>Теплі шкарпетки на зиму</h2><p>Махрова стопа, висока резинка, <b>не тиснуть</b>.</p><ul><li>бавовна 80%</li><li>щільні, не протираються</li></ul><p>Відправка в день замовлення!</p>', ru: '<p>Махровая стопа, высокая резинка.</p>' },
      keywords: i ? null : 'шкарпетки теплі, зимові шкарпетки, махрові шкарпетки', category: { id: 1, caption: i ? 'Подарункові набори' : 'Шкарпетки чоловічі' }, group: { id: 70, name: 'Шкарпетки' }, variation_group_id: 7001,
      presence: 'available', in_stock: true, price: 129, currency: 'UAH', main_image: svg('475569'), images: [{ url: svg('475569') }, { url: svg('0f766e') }], status: 'on_display', quantity_in_stock: s.stock,
    }),
  );
  const onRz = mapRozetkaGoods({
    rz_item_id: 344000010 + i, price_offer_id: s.sku, item_id: 10 + i, name: 'Носки', name_ua: `Шкарпетки махрові Vipuro Winter ${s.size} Чорні`, name_ru: `Носки махровые Vipuro Winter ${s.size} Черные`, url: null, article: s.sku, price: 149, commission_percent: 20,
    description_ua: '<p>Чоловічі махрові шкарпетки Vipuro Winter для холодної пори року. Анатомічна пʼята та плоский шов.</p>', description: null, rz_category: { id: 4628313, title: 'Носки', title_ua: 'Чоловічі шкарпетки' }, rz_group_id: 8001, non_editable_fields: ['name_ua'],
    photo: [svg('1e293b')], photo_preview: null, rz_sell_status: 3, available: 1, upload_status_title: 'Активний', stock_quantity: s.stock,
  })!;
  await listings.ingest({ id: rozetka.id, organizationId: org.id }, onRz);
  const l = await prisma.listing.findFirstOrThrow({ where: { shopId: rozetka.id, externalId: onRz.externalId } });
  await prisma.listingContent.update({
    where: { listingId: l.id },
    data: { attributesAt: new Date(), attributes: [{ id: '1', title: 'Розмір', value: s.size, unit: null }, { id: '2', title: 'Матеріал', value: 'Бавовна, Поліамід, Еластан', unit: null }, { id: '3', title: 'Сезон', value: 'Зима', unit: null }] },
  });
}

const preset = await prisma.pricePreset.create({ data: { organizationId: org.id, name: 'Комісія в ціні, на 9', coverCommission: true, rounding: 'NINE', stockBuffer: 2 } });
await prisma.shop.update({ where: { id: rozetka.id }, data: { presetId: preset.id } });

const people = [
  ['Петренко', 'Іван', '+380671234567'],
  ['Коваленко', 'Олена', '0501112233'],
  ['Шевчук', 'Андрій', '+380931234321'],
  ['Бондар', 'Марія', '0977654321'],
  ['Мельник', 'Тарас', '+380661010101'],
  ['Ткаченко', 'Ірина', '0632223344'],
] as const;
const statuses = ['pending', 'pending', 'received', 'received', 'paid', 'delivered', 'delivered', 'delivered', 'canceled'];
/** A plain coloured square instead of a product photo. */
const picture = (n: number) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="hsl(${n * 50} 60% 70%)"/></svg>`)}`;
const ingest = app.get(OrderIngestService);
let id = 31_000_000;
for (let d = 29; d >= 0; d--) {
  const perDay = 1 + ((d * 7) % 4);
  for (let k = 0; k < perDay; k++) {
    id++;
    const shop = shops[id % 2]!;
    const [last, first, phone] = people[id % people.length]!;
    const lines = [catalog[id % catalog.length]!, ...(id % 3 === 0 ? [catalog[(id + 2) % catalog.length]!] : [])];
    const products = lines.map((p, i) => ({
      id: 900 + catalog.indexOf(p), external_id: p.sku, image: picture(catalog.indexOf(p)), quantity: 1 + ((id + i) % 2), price: (p.price / 100).toFixed(2),
      url: null, name: p.name, total_price: ((p.price * (1 + ((id + i) % 2))) / 100).toFixed(2), measure_unit: 'шт.', sku: p.sku,
    }));
    const total = products.reduce((s, p) => s + Number(p.total_price), 0);
    const status = d < 2 ? 'pending' : statuses[id % statuses.length]!;
    const placed = new Date(Date.now() - d * 86_400_000 - k * 3_600_000);
    const order: PromOrder = {
      id, date_created: placed.toISOString(), client_first_name: first, client_second_name: null, client_last_name: last, client_id: id % 50,
      client_notes: id % 5 === 0 ? 'Передзвоніть перед відправкою' : null, products, phone, email: null, price: total.toFixed(2),
      delivery_option: { id: 1, name: 'Нова Пошта' }, delivery_provider_data: { provider: 'nova_poshta', type: 'W2W', sender_warehouse_id: null, recipient_warehouse_id: '12', declaration_number: status === 'delivered' ? `2045${id}` : '', unified_status: status === 'received' && id % people.length === 2 ? 'rejected' : null },
      delivery_address: 'Київ, Відділення №12', delivery_cost: 0, payment_option: { id: 1, name: id % 2 ? 'Пром-оплата' : 'Накладений платіж' },
      payment_data: { type: 'evopay', status: status === 'paid' || status === 'delivered' ? 'paid' : 'unpaid', status_modified: placed.toISOString() },
      status, cpa_commission: { amount: (total * 0.05).toFixed(2), is_refunded: false },
    };
    await ingest.ingest({ id: shop.id, organizationId: org.id }, mapPromOrder(order));
  }
}

const kyiv = (d: Date) => d.toLocaleString('sv-SE', { timeZone: 'Europe/Kyiv' });
for (const [i, g] of onRozetka.slice(0, 3).entries()) {
  // The last one is new to this seller, but Rozetka knows they rarely collect.
  const [last, first, phone] = i === 2 ? ['Гнатюк', 'Павло', '0680001122'] : people[i]!;
  const at = kyiv(new Date(Date.now() - (i + 1) * 3_600_000));
  const cost = (g.price * (i + 1)).toFixed(2);
  await ingest.ingest(
    { id: rozetka.id, organizationId: org.id },
    mapRozetkaOrder({
      id: 890_000_001 + i, created: at, changed: at, amount: cost, cost, status: i === 0 ? 1 : 26, status_group: 1, user_phone: phone, user_rating: i === 2 ? 3 : 1, user_title: { full_name: `${last} ${first}` },
      delivery: { delivery_service_name: 'Нова Пошта', city: { name_ua: 'Львів' }, place_number: '7', cost: '0' }, payment_type_name: 'Оплата під час отримання',
      purchases: [{ id: i + 1, item_id: g.id, item_name: g.name, price: g.price.toFixed(2), cost, quantity: i + 1, status: 1, item: { article: g.article } }],
    }),
  );
}

const chats = app.get(ConversationIngestService);
const msg = (n: number, body: string, mine: boolean, minutesAgo: number, name: string, phone: string | null): PromChatMessage => ({
  id: n, room_id: '1', room_ident: '', body, date_sent: new Date(Date.now() - minutesAgo * 60_000).toISOString(), type: 'message', status: mine ? 'read' : 'new',
  context_item_id: null, context_item_image_url: null, context_item_type: null, attachments: null, user_name: mine ? 'Vipuro Store' : name, user_ident: mine ? 'shop' : `u-${name}`,
  user_phone: mine ? null : phone, buyer_client_id: 1, is_sender: mine,
});
const rooms: [string, string, string | null, [string, boolean, number][]][] = [
  ['Олена', 'room-a', '0501112233', [['Добрий день! Скло на iPhone 15 є в наявності?', false, 50], ['Вітаю! Так, є 3 шт.', true, 45], ['Супер, а відправите сьогодні?', false, 4]]],
  ['Андрій', 'room-b', null, [['Яка гарантія на зарядку 65W?', false, 120]]],
  ['Марія', 'room-c', '0977654321', [['Дякую, все отримала!', false, 1500], ['Раді допомогти 🙌', true, 1490]]],
];
let n = 1;
for (const [name, ident, phone, list] of rooms) {
  const messages = list.map(([body, mine, ago]) => ({ ...msg(n++, body, mine, ago, name, phone), room_ident: ident }));
  await chats.ingest({ id: shops[0]!.id, organizationId: org.id }, mapPromRoom({ id: n, ident, date_sent: messages.at(-1)!.date_sent, status: 'active', last_message_id: n, buyer_client_id: 1 }, messages));
}

console.log(`Demo ready: ${EMAIL} / demo-password-123 (${id - 31_000_000} orders)`);
await app.close();
