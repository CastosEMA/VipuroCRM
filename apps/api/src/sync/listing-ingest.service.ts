import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import type { NormalizedListing } from '../marketplaces/marketplace.types.js';
import type { IngestResult, IngestShop } from './order-ingest.service.js';

@Injectable()
export class ListingIngestService {
  constructor(private readonly prisma: PrismaService) {}

  async ingest(shop: IngestShop, l: NormalizedListing): Promise<IngestResult> {
    const existing = await this.prisma.listing.findUnique({
      where: { shopId_externalId: { shopId: shop.id, externalId: l.externalId } },
      select: { id: true, productId: true },
    });
    // Auto-link to the catalog by SKU when not linked yet.
    let productId = existing?.productId ?? null;
    if (!productId && l.externalSku) {
      const product = await this.prisma.product.findUnique({
        where: { organizationId_sku: { organizationId: shop.organizationId, sku: l.externalSku } },
        select: { id: true },
      });
      productId = product?.id ?? null;
    }
    const data = {
      externalSku: l.externalSku,
      title: l.title,
      price: l.price,
      currency: l.currency,
      quantity: l.quantity,
      status: l.status,
      externalStatus: l.externalStatus,
      url: l.url,
      imageUrl: l.imageUrl,
      productId,
      syncedAt: new Date(),
    };
    await this.prisma.listing.upsert({
      where: { shopId_externalId: { shopId: shop.id, externalId: l.externalId } },
      create: { ...data, organizationId: shop.organizationId, shopId: shop.id, externalId: l.externalId },
      update: data,
    });
    return existing ? 'updated' : 'created';
  }
}
