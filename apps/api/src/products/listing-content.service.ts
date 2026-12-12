import { BadGatewayException, BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import { type ListingAttribute, MarketplaceAuthError, MarketplaceError } from '../marketplaces/marketplace.types.js';
import { MarketplaceRegistry } from '../marketplaces/marketplace.registry.js';
import { ShopCredentialsService } from '../shops/shop-credentials.service.js';
import { CONTENT_LIMITS, contentIssues, htmlToText } from './content.rules.js';

/** How one product is presented on every marketplace. Read-only: nothing here changes the live listings. */
@Injectable()
export class ListingContentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly credentials: ShopCredentialsService,
    private readonly registry: MarketplaceRegistry,
  ) {}

  async forProduct(organizationId: string, productId: string) {
    const listings = await this.prisma.listing.findMany({
      where: { organizationId, productId, status: { not: 'DELETED' } },
      include: { content: true, shop: { select: { id: true, name: true, marketplace: true } } },
      orderBy: [{ shop: { createdAt: 'asc' } }, { title: 'asc' }],
    });
    return listings.map((l) => ({
      listingId: l.id,
      shop: l.shop,
      title: l.title,
      url: l.url,
      canLoadAttributes: this.registry.isSupported(l.shop.marketplace) && this.registry.get(l.shop.marketplace).capabilities.listingAttributes,
      limits: CONTENT_LIMITS[l.shop.marketplace],
      content: l.content && {
        titleUk: l.content.titleUk,
        titleRu: l.content.titleRu,
        descriptionUk: htmlToText(l.content.descriptionUk) || null,
        descriptionRu: htmlToText(l.content.descriptionRu) || null,
        keywords: l.content.keywords,
        category: l.content.category,
        categoryId: l.content.categoryId,
        images: l.content.images,
        lockedFields: l.content.lockedFields,
        attributes: l.content.attributes as unknown as ListingAttribute[] | null,
        attributesAt: l.content.attributesAt,
        issues: contentIssues(l.shop.marketplace, l.content),
      },
    }));
  }

  /** Rozetka returns characteristics one item at a time, so they are loaded when someone asks for them. */
  async loadAttributes(organizationId: string, listingId: string) {
    const listing = await this.prisma.listing.findFirst({ where: { id: listingId, organizationId } });
    if (!listing) throw new NotFoundException('Listing not found');
    const { shop, adapter, creds } = await this.credentials.forShop(organizationId, listing.shopId);
    if (!adapter.capabilities.listingAttributes) throw new BadRequestException('Цей маркетплейс не віддає характеристики через API');
    let attributes: ListingAttribute[];
    try {
      attributes = await adapter.fetchListingAttributes(creds, listing.externalId);
    } catch (err) {
      if (err instanceof MarketplaceAuthError) {
        await this.prisma.shop.update({ where: { id: shop.id }, data: { status: 'AUTH_ERROR', lastError: err.message } });
        throw new BadGatewayException('Маркетплейс відхилив токен магазину. Оновіть токен у розділі «Магазини».');
      }
      if (err instanceof MarketplaceError) throw new BadGatewayException(`Не вдалося взяти характеристики. ${err.message}`);
      throw err;
    }
    const data = { attributes: attributes as object[], attributesAt: new Date() };
    await this.prisma.listingContent.upsert({ where: { listingId }, create: { listingId, organizationId, ...data }, update: data });
    return { attributes };
  }
}
