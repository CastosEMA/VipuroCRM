import {
  Logger,
  MiddlewareConsumer,
  Module,
  NestModule,
  RequestMethod,
} from '@nestjs/common';
import * as cors from 'cors';
import { MongooseModule } from '@nestjs/mongoose';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { MicrotronModule } from './modules/microtron/microtron.module';
import configuration from './config/configuration';
import { LoggerMiddleware } from '@common/middlewares';
import { TelegramModule } from './modules/telegram/telegram.module';
import { SeedsModule } from './modules/seeds/seeds.module';
import { TranslateModule } from './modules/translate/translate.module';
import { RedisModule } from './modules/redis/redis.module';
import { JobModule } from './modules/job/job.module';
import { AdminModule } from './modules/admin/admin.module';
import { CrmModule } from './modules/crm/crm.module';
import { SyncModule } from './modules/sync/sync.module';
import { PromModule } from './modules/prom/prom.module';
import { RozetkaModule } from './modules/rozetka/rozetka.module';
import { NovaposhtaModule } from './modules/novaposhta/novaposhta.module';
import { CompanyModule } from './modules/company/company.module';
import { AuthModule } from './modules/auth/auth.module';
import { ShopModule } from './modules/shop/shop.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      load: [configuration],
    }),
    MongooseModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: function (configService: ConfigService) {
        this.connectionName = configService.get('mongo.name');

        return {
          uri: configService.get('mongo.url'),
          retryAttempts: 3,
          retryDelay: 500,
          // replicaSet: 'rs0',
          connectionFactory: (connection) => {
            const { tenantPlugin } = require('./database/plugins/tenant.plugin');
            connection.plugin(tenantPlugin);
            return connection;
          },
        };
      },
    }),
    SeedsModule,
    RedisModule,       // global
    JobModule,         // global
    TranslateModule,   // global
    CompanyModule,     // global — multi-tenancy
    ShopModule,
    AuthModule,
    TelegramModule,
    MicrotronModule,
    PromModule,
    RozetkaModule,
    NovaposhtaModule,
    SyncModule,
    CrmModule,
    AdminModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule implements NestModule {
  private readonly logger = new Logger(this.constructor.name);

  constructor(private configService: ConfigService) {}

  configure(consumer: MiddlewareConsumer) {
    const isDev = this.configService.get('isDev');
    const whitelist = this.configService.get('cors.whiteList');

    consumer
      .apply(
        cors({
          origin: (origin, callback) => {
            this.logger.debug('Request from origin:', { origin });

            // if (whitelist.includes(origin) || isDev) {
            if (true) {
              // TODO: bug?
              callback(null, origin);
            } else {
              callback(new Error('Not allowed by CORS'));
            }
          },
        }),
        require('./common/middleware/tenant.middleware').TenantMiddleware,
        LoggerMiddleware,
      )
      .exclude({ path: '/admin/jobs/api/queues', method: RequestMethod.ALL })
      .forRoutes({ path: '*', method: RequestMethod.ALL });
  }
}
