-- Prom was asked for changes in Kyiv time while it reads UTC, so changes were missed.
-- Forget how far Prom shops got: the next sync reads recent orders and all listings again (upserts).
UPDATE "Shop" SET "syncState" = "syncState" - 'ORDERS' - 'LISTINGS' WHERE marketplace = 'PROM';
