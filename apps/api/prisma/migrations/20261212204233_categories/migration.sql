-- AlterTable
ALTER TABLE "ListingContent" ADD COLUMN     "categoryId" TEXT,
ADD COLUMN     "ownCategory" TEXT;

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "categoryId" UUID,
ADD COLUMN     "rozetkaCategoryId" TEXT,
ADD COLUMN     "rozetkaCategoryName" TEXT;

-- CreateTable
CREATE TABLE "Category" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "rozetkaId" TEXT,
    "rozetkaName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Category_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Category_organizationId_name_key" ON "Category"("organizationId", "name");

-- CreateIndex
CREATE INDEX "Product_organizationId_categoryId_idx" ON "Product"("organizationId", "categoryId");

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Category" ADD CONSTRAINT "Category_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Read every listing once more: the seller's own groups were not stored before.
UPDATE "Shop" SET "syncState" = "syncState" - 'LISTINGS';
