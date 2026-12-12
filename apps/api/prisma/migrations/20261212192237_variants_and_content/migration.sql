-- AlterTable
ALTER TABLE "Listing" ADD COLUMN     "variantGroup" TEXT;

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "groupId" UUID,
ADD COLUMN     "options" JSONB NOT NULL DEFAULT '{}';

-- CreateTable
CREATE TABLE "ProductGroup" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "axes" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ListingContent" (
    "listingId" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "titleUk" TEXT,
    "titleRu" TEXT,
    "descriptionUk" TEXT,
    "descriptionRu" TEXT,
    "keywords" TEXT,
    "category" TEXT,
    "images" TEXT[],
    "lockedFields" TEXT[],
    "attributes" JSONB,
    "attributesAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ListingContent_pkey" PRIMARY KEY ("listingId")
);

-- CreateIndex
CREATE INDEX "ProductGroup_organizationId_idx" ON "ProductGroup"("organizationId");

-- CreateIndex
CREATE INDEX "ListingContent_organizationId_idx" ON "ListingContent"("organizationId");

-- CreateIndex
CREATE INDEX "Listing_shopId_variantGroup_idx" ON "Listing"("shopId", "variantGroup");

-- CreateIndex
CREATE INDEX "Product_groupId_idx" ON "Product"("groupId");

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "ProductGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductGroup" ADD CONSTRAINT "ProductGroup_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ListingContent" ADD CONSTRAINT "ListingContent_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "Listing"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Prom only returns listings changed since the last sync; forget that point so every listing is read once more with its texts.
UPDATE "Shop" SET "syncState" = "syncState" - 'LISTINGS';
