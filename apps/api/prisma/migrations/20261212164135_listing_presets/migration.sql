-- CreateEnum
CREATE TYPE "PresetMode" AS ENUM ('MARKUP', 'MARGIN');

-- CreateEnum
CREATE TYPE "PriceRounding" AS ENUM ('UNIT', 'TEN', 'NINE');

-- AlterTable
ALTER TABLE "Listing" ADD COLUMN     "commissionBp" INTEGER,
ADD COLUMN     "linkLocked" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "manualPrice" INTEGER,
ADD COLUMN     "packSize" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "presetId" UUID,
ADD COLUMN     "pushError" TEXT,
ADD COLUMN     "pushedAt" TIMESTAMP(3),
ADD COLUMN     "pushedQuantity" INTEGER;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "stockTracked" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN     "packSize" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "Shop" ADD COLUMN     "autoPushStock" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "presetId" UUID;

-- CreateTable
CREATE TABLE "PricePreset" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "mode" "PresetMode" NOT NULL DEFAULT 'MARKUP',
    "percentBp" INTEGER NOT NULL DEFAULT 0,
    "fixedAmount" INTEGER NOT NULL DEFAULT 0,
    "coverCommission" BOOLEAN NOT NULL DEFAULT false,
    "commissionBp" INTEGER,
    "rounding" "PriceRounding" NOT NULL DEFAULT 'UNIT',
    "stockBuffer" INTEGER NOT NULL DEFAULT 0,
    "maxQuantity" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PricePreset_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PricePreset_organizationId_name_key" ON "PricePreset"("organizationId", "name");

-- AddForeignKey
ALTER TABLE "Shop" ADD CONSTRAINT "Shop_presetId_fkey" FOREIGN KEY ("presetId") REFERENCES "PricePreset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PricePreset" ADD CONSTRAINT "PricePreset_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Listing" ADD CONSTRAINT "Listing_presetId_fkey" FOREIGN KEY ("presetId") REFERENCES "PricePreset"("id") ON DELETE SET NULL ON UPDATE CASCADE;
