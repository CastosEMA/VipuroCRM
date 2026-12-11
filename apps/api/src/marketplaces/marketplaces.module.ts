import { Global, Module } from '@nestjs/common';
import { MarketplaceRegistry } from './marketplace.registry.js';
import { PromAdapter } from './prom/prom.adapter.js';

@Global()
@Module({ providers: [PromAdapter, MarketplaceRegistry], exports: [MarketplaceRegistry, PromAdapter] })
export class MarketplacesModule {}
