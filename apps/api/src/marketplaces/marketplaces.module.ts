import { Global, Module } from '@nestjs/common';
import { MarketplaceRegistry } from './marketplace.registry.js';
import { PromAdapter } from './prom/prom.adapter.js';
import { RozetkaAdapter } from './rozetka/rozetka.adapter.js';

@Global()
@Module({ providers: [PromAdapter, RozetkaAdapter, MarketplaceRegistry], exports: [MarketplaceRegistry, PromAdapter, RozetkaAdapter] })
export class MarketplacesModule {}
