import { type DynamicModule, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { PrismaExceptionFilter } from './common/prisma-exception.filter.js';
import { CategoriesModule } from './categories/categories.module.js';
import { ConfigModule, ENV } from './config/config.module.js';
import type { Env } from './config/env.js';
import { ConversationsModule } from './conversations/conversations.module.js';
import { CryptoModule } from './crypto/crypto.module.js';
import { CustomersModule } from './customers/customers.module.js';
import { DashboardModule } from './dashboard/dashboard.module.js';
import { DatabaseModule } from './database/database.module.js';
import { HealthController } from './health/health.controller.js';
import { MailModule } from './mail/mail.module.js';
import { MarketplacesModule } from './marketplaces/marketplaces.module.js';
import { NovaPoshtaModule } from './nova-poshta/nova-poshta.module.js';
import { OrdersModule } from './orders/orders.module.js';
import { OrganizationsModule } from './organizations/organizations.module.js';
import { PricingModule } from './pricing/pricing.module.js';
import { ProductsModule } from './products/products.module.js';
import { ShopsModule } from './shops/shops.module.js';
import { StockModule } from './stock/stock.module.js';
import { SyncModule } from './sync/sync.module.js';
import { TelegramModule } from './telegram/telegram.module.js';

@Module({
  imports: [
    LoggerModule.forRootAsync({
      inject: [ENV],
      useFactory: (env: Env) => ({
        pinoHttp: {
          level: env.NODE_ENV === 'production' ? 'info' : env.NODE_ENV === 'test' ? 'silent' : 'debug',
          transport: env.NODE_ENV === 'development' ? { target: 'pino-pretty', options: { singleLine: true } } : undefined,
          redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
          autoLogging: { ignore: (req) => req.url === '/api/health' },
        },
      }),
    }),
    ThrottlerModule.forRootAsync({
      inject: [ENV],
      useFactory: (env: Env) => ({
        throttlers: [{ name: 'default', ttl: 60_000, limit: 300 }],
        skipIf: () => env.NODE_ENV === 'test',
        errorMessage: 'Забагато спроб. Зачекайте хвилину.',
      }),
    }),
    DatabaseModule,
    CryptoModule,
    AuditModule,
    MailModule,
    AuthModule,
    MarketplacesModule,
    StockModule,
    PricingModule,
    ShopsModule,
    OrganizationsModule,
    OrdersModule,
    NovaPoshtaModule,
    CustomersModule,
    CategoriesModule,
    ProductsModule,
    ConversationsModule,
    DashboardModule,
    TelegramModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_FILTER, useClass: PrismaExceptionFilter },
  ],
})
export class AppModule {
  static forRoot(env: Env): DynamicModule {
    return {
      module: AppModule,
      imports: [ConfigModule.forRoot(env), SyncModule.forRoot({ driver: env.QUEUE_DRIVER, workers: env.SYNC_WORKERS_ENABLED, redisUrl: env.REDIS_URL })],
    };
  }
}
