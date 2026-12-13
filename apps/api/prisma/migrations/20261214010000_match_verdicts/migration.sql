ALTER TABLE "Organization" ADD COLUMN "shareMatches" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "MatchVerdict" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "listingId" UUID,
    "productId" UUID,
    "same" BOOLEAN NOT NULL,
    "listingTitle" TEXT NOT NULL,
    "productName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MatchVerdict_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "MatchVerdict_listingId_productId_key" ON "MatchVerdict"("listingId", "productId");
CREATE INDEX "MatchVerdict_organizationId_idx" ON "MatchVerdict"("organizationId");
CREATE INDEX "MatchVerdict_updatedAt_idx" ON "MatchVerdict"("updatedAt");
CREATE INDEX "MatchVerdict_productId_idx" ON "MatchVerdict"("productId");

ALTER TABLE "MatchVerdict" ADD CONSTRAINT "MatchVerdict_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MatchVerdict" ADD CONSTRAINT "MatchVerdict_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "Listing"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "MatchVerdict" ADD CONSTRAINT "MatchVerdict_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;
