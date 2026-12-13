-- When an order already in the CRM got its outcome. Stays empty for outcomes imported together with the order.
ALTER TABLE "Order" ADD COLUMN "outcomeAt" TIMESTAMP(3);

CREATE TABLE "TelegramLink" (
    "id" UUID NOT NULL,
    "membershipId" UUID NOT NULL,
    "chatId" TEXT,
    "connectedAt" TIMESTAMP(3),
    "codeHash" TEXT,
    "codeExpiresAt" TIMESTAMP(3),
    "orders" BOOLEAN NOT NULL DEFAULT true,
    "chats" BOOLEAN NOT NULL DEFAULT true,
    "parcels" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TelegramLink_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TelegramLink_membershipId_key" ON "TelegramLink"("membershipId");
CREATE UNIQUE INDEX "TelegramLink_codeHash_key" ON "TelegramLink"("codeHash");
CREATE INDEX "TelegramLink_chatId_idx" ON "TelegramLink"("chatId");
ALTER TABLE "TelegramLink" ADD CONSTRAINT "TelegramLink_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "Membership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "TelegramNotice" (
    "linkId" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TelegramNotice_pkey" PRIMARY KEY ("linkId", "key")
);
ALTER TABLE "TelegramNotice" ADD CONSTRAINT "TelegramNotice_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "TelegramLink"("id") ON DELETE CASCADE ON UPDATE CASCADE;
