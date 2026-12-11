import { Module } from '@nestjs/common';
import { PromController } from './prom.controller';
import { PromService } from './prom.service';
import { PromProductsController } from './products/products.controller';
import { PromProductsService } from './products/products.service';
import { PromClientsController } from './clients/clients.controller';
import { PromClientsService } from './clients/clients.service';
import { PromOrdersController } from './orders/orders.controller';
import { PromOrdersService } from './orders/orders.service';
import { PromMessagesController } from './messages/messages.controller';
import { PromMessagesService } from './messages/messages.service';
import { ShopModule } from '../shop/shop.module';

@Module({
  imports: [ShopModule],
  controllers: [
    PromController,
    PromProductsController,
    PromClientsController,
    PromOrdersController,
    PromMessagesController,
  ],
  providers: [
    PromService,
    PromProductsService,
    PromClientsService,
    PromOrdersService,
    PromMessagesService,
  ],
  exports: [PromProductsService, PromClientsService, PromOrdersService, PromMessagesService],
})
export class PromModule {}

