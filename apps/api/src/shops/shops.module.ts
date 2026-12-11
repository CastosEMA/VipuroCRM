import { Global, Module } from '@nestjs/common';
import { ShopCredentialsService } from './shop-credentials.service.js';
import { ShopsController } from './shops.controller.js';
import { ShopsService } from './shops.service.js';

@Global()
@Module({ controllers: [ShopsController], providers: [ShopsService, ShopCredentialsService], exports: [ShopCredentialsService] })
export class ShopsModule {}
