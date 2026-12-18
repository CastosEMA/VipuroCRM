import { Injectable, NotFoundException } from '@nestjs/common';
import { CryptoService } from '../crypto/crypto.service.js';
import { PrismaService } from '../database/prisma.service.js';
import { MarketplaceRegistry } from '../marketplaces/marketplace.registry.js';

/** Single place that decrypts shop credentials. */
@Injectable()
export class ShopCredentialsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly registry: MarketplaceRegistry,
  ) {}

  async forShop(organizationId: string, shopId: string) {
    const shop = await this.prisma.shop.findFirst({ where: { id: shopId, organizationId } });
    if (!shop) throw new NotFoundException('Shop not found');
    const adapter = this.registry.get(shop.marketplace);
    return { shop, adapter, creds: this.crypto.decryptJson<unknown>(shop.credentialsEncrypted) };
  }
}
