import { BadRequestException, Injectable } from '@nestjs/common';
import type { Marketplace } from '../generated/prisma/enums.js';
import type { MarketplaceAdapter } from './marketplace.types.js';
import { PromAdapter } from './prom/prom.adapter.js';
import { RozetkaAdapter } from './rozetka/rozetka.adapter.js';

/** Resolves the adapter for a shop's marketplace. Add OLX here. */
@Injectable()
export class MarketplaceRegistry {
  private readonly adapters: Map<Marketplace, MarketplaceAdapter>;

  constructor(prom: PromAdapter, rozetka: RozetkaAdapter) {
    this.adapters = new Map<Marketplace, MarketplaceAdapter>([
      ['PROM', prom as MarketplaceAdapter],
      ['ROZETKA', rozetka as MarketplaceAdapter],
    ]);
  }

  get(marketplace: Marketplace): MarketplaceAdapter {
    const adapter = this.adapters.get(marketplace);
    if (!adapter) throw new BadRequestException(`Integration with ${marketplace} is not available yet`);
    return adapter;
  }

  isSupported(marketplace: Marketplace) {
    return this.adapters.has(marketplace);
  }

  describe() {
    return (['PROM', 'ROZETKA', 'OLX'] as Marketplace[]).map((m) => {
      const a = this.adapters.get(m);
      return {
        marketplace: m,
        available: Boolean(a),
        capabilities: a?.capabilities ?? null,
        pushableStatuses: a?.pushableStatuses ?? [],
        cancelReasons: a?.cancelReasons ?? [],
        /** Posts whose stickers it prints and whose waybills it makes. */
        post: { labels: a?.post?.labels ?? [], creates: a?.post?.creates ?? [] },
      };
    });
  }
}
