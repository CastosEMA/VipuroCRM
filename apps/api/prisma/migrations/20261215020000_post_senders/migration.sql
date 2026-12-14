-- One Nova Poshta account per organization becomes a list of senders; what was connected stays, as the common one.
ALTER TABLE "PostAccount" RENAME TO "PostSender";
ALTER TABLE "PostSender" DROP CONSTRAINT "PostAccount_pkey";
ALTER TABLE "PostSender" RENAME CONSTRAINT "PostAccount_organizationId_fkey" TO "PostSender_organizationId_fkey";
ALTER TABLE "PostSender"
  ADD COLUMN "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN "name" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "isDefault" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
UPDATE "PostSender" SET "isDefault" = true, "name" = COALESCE("contactName", 'Нова Пошта');
ALTER TABLE "PostSender" ALTER COLUMN "id" DROP DEFAULT, ALTER COLUMN "name" DROP DEFAULT;
ALTER TABLE "PostSender" ADD CONSTRAINT "PostSender_pkey" PRIMARY KEY ("id");
CREATE INDEX "PostSender_organizationId_idx" ON "PostSender"("organizationId");

-- AlterTable
ALTER TABLE "Shop" ADD COLUMN "postSenderId" UUID;
ALTER TABLE "Shop" ADD CONSTRAINT "Shop_postSenderId_fkey" FOREIGN KEY ("postSenderId") REFERENCES "PostSender"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "Waybill" ADD COLUMN "postSenderId" UUID, ADD COLUMN "senderName" TEXT;
ALTER TABLE "Waybill" ADD CONSTRAINT "Waybill_postSenderId_fkey" FOREIGN KEY ("postSenderId") REFERENCES "PostSender"("id") ON DELETE SET NULL ON UPDATE CASCADE;
