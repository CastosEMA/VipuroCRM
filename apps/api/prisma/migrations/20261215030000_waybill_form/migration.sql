-- AlterTable
ALTER TABLE "Waybill" ADD COLUMN     "carrier" TEXT NOT NULL DEFAULT 'nova_poshta',
ADD COLUMN     "form" JSONB;
