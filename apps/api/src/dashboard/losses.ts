import type { PrismaService } from '../database/prisma.service.js';

/** Stock that has not sold for this long is "lying". Products added later are too new to say. */
export const IDLE_DAYS = 30;
const DAY = 86_400_000;

type Row = Record<string, bigint | number | null>;
const n = (v: bigint | number | null | undefined) => Number(v ?? 0);

/**
 * Where the money of a period went: parcels the buyers did not collect, marketplace commissions,
 * sales below cost, and stock that does not sell. Orders count by the day they were placed.
 */
export async function losses(prisma: PrismaService, organizationId: string, since: Date, until: Date, now = new Date()) {
  const idleSince = new Date(now.getTime() - IDLE_DAYS * DAY);
  const [parcels, avg, canceled, commission, margins, idle, costed] = (await Promise.all([
    prisma.$queryRaw<Row[]>`
      SELECT count(*) FILTER (WHERE outcome = 'NOT_COLLECTED') AS count,
             count(*) FILTER (WHERE outcome = 'RECEIVED') AS received,
             coalesce(sum(subtotal) FILTER (WHERE outcome = 'NOT_COLLECTED'), 0) AS goods,
             count("parcelCost") FILTER (WHERE outcome = 'NOT_COLLECTED') AS priced,
             coalesce(sum("parcelCost") FILTER (WHERE outcome = 'NOT_COLLECTED'), 0) AS cost
      FROM "Order" WHERE "organizationId" = ${organizationId}::uuid AND "placedAt" >= ${since} AND "placedAt" < ${until}`,
    // For refused parcels whose price is unknown (other posts, or not asked yet), the seller's usual price.
    prisma.$queryRaw<Row[]>`
      SELECT round(avg(cost)) AS cost FROM (
        SELECT "parcelCost" AS cost FROM "Order" WHERE "organizationId" = ${organizationId}::uuid AND "parcelCost" > 0 ORDER BY "placedAt" DESC LIMIT 200
      ) t`,
    prisma.$queryRaw<Row[]>`
      SELECT count(*) AS count, count(*) FILTER (WHERE outcome = 'BUYER_CANCELED') AS "byBuyer", coalesce(sum(subtotal), 0) AS goods
      FROM "Order" WHERE "organizationId" = ${organizationId}::uuid AND "placedAt" >= ${since} AND "placedAt" < ${until} AND status = 'CANCELED'`,
    // Prom says its commission per order. Rozetka does not, so it is the listing's percent of each line.
    prisma.$queryRaw<Row[]>`
      SELECT coalesce(sum(o.commission) FILTER (WHERE o.commission > 0), 0) AS actual,
             coalesce((SELECT sum(round(i.total * l."commissionBp" / 10000.0))
                       FROM "OrderItem" i JOIN "Order" x ON x.id = i."orderId"
                       JOIN "Listing" l ON l."shopId" = x."shopId" AND l."externalId" = i."externalId"
                       WHERE x."organizationId" = ${organizationId}::uuid AND x."placedAt" >= ${since} AND x."placedAt" < ${until}
                         AND x.status NOT IN ('CANCELED', 'RETURNED') AND x.commission = 0 AND l."commissionBp" IS NOT NULL), 0) AS estimated
      FROM "Order" o WHERE o."organizationId" = ${organizationId}::uuid AND o."placedAt" >= ${since} AND o."placedAt" < ${until}
        AND o.status NOT IN ('CANCELED', 'RETURNED')`,
    // Only orders whose every line has a purchase cost: a missing one would make any sale look profitable.
    prisma.$queryRaw<Row[]>`
      WITH lines AS (
        SELECT i."orderId",
               bool_and(coalesce(p.cost, 0) > 0) AS costed,
               sum(coalesce(p.cost, 0) * i."packSize" * i.quantity) AS cost,
               sum(round(i.total * coalesce(l."commissionBp", 0) / 10000.0)) AS commission
        FROM "OrderItem" i JOIN "Order" o ON o.id = i."orderId"
        LEFT JOIN "Product" p ON p.id = i."productId"
        LEFT JOIN "Listing" l ON l."shopId" = o."shopId" AND l."externalId" = i."externalId"
        WHERE o."organizationId" = ${organizationId}::uuid AND o."placedAt" >= ${since} AND o."placedAt" < ${until}
          AND o.status NOT IN ('CANCELED', 'RETURNED')
        GROUP BY 1
      ), profit AS (
        SELECT o.subtotal - (CASE WHEN o.commission > 0 THEN o.commission ELSE x.commission END) - x.cost AS amount
        FROM lines x JOIN "Order" o ON o.id = x."orderId" WHERE x.costed
      )
      SELECT count(*) AS checked, count(*) FILTER (WHERE amount < 0) AS count, coalesce(-sum(amount) FILTER (WHERE amount < 0), 0) AS amount FROM profit`,
    prisma.$queryRaw<Row[]>`
      SELECT count(*) AS count, coalesce(sum(p."stockOnHand"), 0) AS units, coalesce(sum(p."stockOnHand" * p.cost), 0) AS value,
             count(*) FILTER (WHERE p.cost = 0) AS "withoutCost"
      FROM "Product" p
      WHERE p."organizationId" = ${organizationId}::uuid AND NOT p."isArchived" AND p."stockOnHand" > 0 AND p."createdAt" < ${idleSince}
        AND NOT EXISTS (SELECT 1 FROM "OrderItem" i JOIN "Order" o ON o.id = i."orderId" WHERE i."productId" = p.id AND o."placedAt" >= ${idleSince})`,
    prisma.$queryRaw<Row[]>`SELECT count(*) AS count FROM "Product" WHERE "organizationId" = ${organizationId}::uuid AND NOT "isArchived" AND cost > 0`,
  ])).map((rows) => rows[0] ?? {}) as [Row, Row, Row, Row, Row, Row, Row];

  const count = n(parcels.count);
  const unpriced = count - n(parcels.priced);
  const usual = avg.cost === null ? null : n(avg.cost);
  // There and back: a refused parcel is paid for twice.
  const delivery = 2 * (n(parcels.cost) + (usual ?? 0) * unpriced);
  const estimated = n(commission.estimated);
  return {
    notCollected: { count, received: n(parcels.received), goods: n(parcels.goods), delivery, guessed: usual === null ? 0 : unpriced, unknown: usual === null ? unpriced : 0 },
    canceled: { count: n(canceled.count), byBuyer: n(canceled.byBuyer), goods: n(canceled.goods) },
    commission: { amount: n(commission.actual) + estimated, estimated },
    belowCost: n(margins.checked) ? { count: n(margins.count), amount: n(margins.amount), checked: n(margins.checked) } : null,
    idle: { days: IDLE_DAYS, count: n(idle.count), units: n(idle.units), value: n(idle.value), withoutCost: n(idle.withoutCost) },
    costsMissing: n(costed.count) === 0,
  };
}
