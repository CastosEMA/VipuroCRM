CREATE TYPE "OrderOutcome" AS ENUM ('RECEIVED', 'NOT_COLLECTED', 'BUYER_CANCELED');
ALTER TABLE "Order" ADD COLUMN "outcome" "OrderOutcome", ADD COLUMN "buyerRating" SMALLINT;

-- Orders already imported: the same rules as prom.mapper.ts and rozetka.mapper.ts, read from the stored payload.
UPDATE "Order" o SET "outcome" = (CASE
    WHEN o.raw->'delivery_provider_data'->>'unified_status' = 'rejected' THEN 'NOT_COLLECTED'
    WHEN o.raw->'cancellation'->>'initiator' = 'user' AND o.raw->'cancellation'->>'title' !~* 'оплат' THEN 'BUYER_CANCELED'
    WHEN o."externalStatus" = 'delivered' OR o.raw->'delivery_provider_data'->>'unified_status' IN ('delivered', 'delivered_cash_cruise') THEN 'RECEIVED'
  END)::"OrderOutcome"
FROM "Shop" s WHERE s.id = o."shopId" AND s.marketplace = 'PROM';

UPDATE "Order" o SET
  "outcome" = (CASE
    WHEN o."externalStatus" IN ('6', '68') THEN 'RECEIVED'
    WHEN o."externalStatus" IN ('11', '12') THEN 'NOT_COLLECTED'
    WHEN o."externalStatus" IN ('40', '45', '50') THEN 'BUYER_CANCELED'
  END)::"OrderOutcome",
  "buyerRating" = CASE WHEN o.raw->>'user_rating' IN ('1', '2', '3') THEN (o.raw->>'user_rating')::smallint END
FROM "Shop" s WHERE s.id = o."shopId" AND s.marketplace = 'ROZETKA';
