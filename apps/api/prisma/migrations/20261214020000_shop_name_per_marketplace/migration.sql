-- One brand may sell under the same name on several marketplaces.
CREATE UNIQUE INDEX "Shop_organizationId_marketplace_name_key" ON "Shop"("organizationId", "marketplace", "name");
DROP INDEX "Shop_organizationId_name_key";
