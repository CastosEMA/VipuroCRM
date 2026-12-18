-- CreateEnum
CREATE TYPE "CodMode" AS ENUM ('TRANSFER', 'CONTROL');

-- CreateEnum
CREATE TYPE "WaybillState" AS ENUM ('CREATING', 'CREATED', 'UNKNOWN');

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "completeTries" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "parcelCheckedAt" TIMESTAMP(3),
ADD COLUMN     "parcelCode" INTEGER,
ADD COLUMN     "parcelNumber" TEXT,
ADD COLUMN     "parcelReceivedAt" TIMESTAMP(3),
ADD COLUMN     "parcelStatus" TEXT;

-- AlterTable
ALTER TABLE "Shop" ADD COLUMN     "autoComplete" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "autoCompleteSince" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "PostAccount" (
    "organizationId" UUID NOT NULL,
    "apiKeyEncrypted" TEXT NOT NULL,
    "senderRef" TEXT,
    "senderName" TEXT,
    "contactRef" TEXT,
    "contactName" TEXT,
    "contactPhone" TEXT,
    "cityRef" TEXT,
    "cityName" TEXT,
    "warehouseRef" TEXT,
    "warehouseName" TEXT,
    "codMode" "CodMode" NOT NULL DEFAULT 'TRANSFER',
    "senderPays" BOOLEAN NOT NULL DEFAULT false,
    "weightGrams" INTEGER NOT NULL DEFAULT 1000,
    "lengthCm" INTEGER NOT NULL DEFAULT 30,
    "widthCm" INTEGER NOT NULL DEFAULT 20,
    "heightCm" INTEGER NOT NULL DEFAULT 10,
    "description" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PostAccount_pkey" PRIMARY KEY ("organizationId")
);

-- CreateTable
CREATE TABLE "Waybill" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "state" "WaybillState" NOT NULL DEFAULT 'CREATING',
    "documentRef" TEXT,
    "number" TEXT,
    "recipientName" TEXT NOT NULL,
    "recipientPhone" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "senderPays" BOOLEAN NOT NULL,
    "declared" INTEGER NOT NULL,
    "cod" INTEGER NOT NULL,
    "codFee" INTEGER,
    "deliveryCost" INTEGER,
    "estimatedDate" TEXT,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Waybill_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Waybill_orderId_key" ON "Waybill"("orderId");

-- CreateIndex
CREATE INDEX "Waybill_organizationId_idx" ON "Waybill"("organizationId");

-- AddForeignKey
ALTER TABLE "PostAccount" ADD CONSTRAINT "PostAccount_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Waybill" ADD CONSTRAINT "Waybill_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Waybill" ADD CONSTRAINT "Waybill_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

