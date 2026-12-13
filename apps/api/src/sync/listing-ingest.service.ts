import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import type { NormalizedListing } from '../marketplaces/marketplace.types.js';
import { sameBySku } from '../products/matching.rules.js';
import type { IngestResult, IngestShop } from './order-ingest.service.js';

@Injectable()
export class ListingIngestService {
  constructor(private readonly prisma: PrismaService) {}

  async ingest(shop: IngestShop, l: NormalizedListing): Promise<IngestResult> {
    const existing = await this.prisma.listing.findUnique({
      where: { shopId_externalId: { shopId: shop.id, externalId: l.externalId } },
      select: { id: true, productId: true, linkLocked: true },
    });
    // Auto-link to the catalog by SKU, unless the user has unlinked this listing or the titles contradict each other.
    let productId = existing?.productId ?? null;
    if (!productId && !existing?.linkLocked && l.externalSku) {
      const product = await this.prisma.product.findUnique({
        where: { organizationId_sku: { organizationId: shop.organizationId, sku: l.externalSku } },
        select: { id: true, sku: true, name: true },
      });
      if (product && sameBySku({ title: l.title, sku: l.externalSku }, product)) productId = product.id;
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
      ...(l.commissionBp !== undefined ? { commissionBp: l.commissionBp } : {}),
      ...(l.variantGroup !== undefined ? { variantGroup: l.variantGroup } : {}),
      syncedAt: new Date(),
    };
    const content = l.content && { ...l.content, organizationId: shop.organizationId };
    await this.prisma.listing.upsert({
      where: { shopId_externalId: { shopId: shop.id, externalId: l.externalId } },
      create: { ...data, organizationId: shop.organizationId, shopId: shop.id, externalId: l.externalId, ...(content ? { content: { create: content } } : {}) },
      update: { ...data, ...(content ? { content: { upsert: { create: content, update: content } } } : {}) },
    });
    return existing ? 'updated' : 'created';
  }
}
