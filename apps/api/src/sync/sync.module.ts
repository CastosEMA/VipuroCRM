import { BullModule } from '@nestjs/bullmq';
import { type DynamicModule, Global, Module } from '@nestjs/common';
import { redisConnection } from '../config/redis.js';
import { BullSyncQueue } from './bull-sync-queue.js';
import { ConversationIngestService } from './conversation-ingest.service.js';
import { InlineSyncQueue } from './inline-sync-queue.js';
import { ListingIngestService } from './listing-ingest.service.js';
import { OrderIngestService } from './order-ingest.service.js';
import { SYNC_QUEUE } from './sync.constants.js';
import { SyncProcessor } from './sync.processor.js';
import { SyncQueue } from './sync-queue.js';
import { SyncRunner } from './sync-runner.service.js';
import { SyncScheduler } from './sync.scheduler.js';

const core = [OrderIngestService, ConversationIngestService, ListingIngestService, SyncRunner, SyncScheduler];

@Global()
@Module({})
export class SyncModule {
  /**
   * driver "bullmq": Redis-backed, survives restarts, scales to many workers.
   *   Run API with SYNC_WORKERS_ENABLED=false and a separate worker process to split roles.
   * driver "inline": in-process timers. No Redis. Single instance only.
   */
  static forRoot(opts: { driver: 'bullmq' | 'inline'; workers: boolean; redisUrl: string }): DynamicModule {
    if (opts.driver === 'inline') {
      return {
        module: SyncModule,
        providers: [...core, InlineSyncQueue, { provide: SyncQueue, useExisting: InlineSyncQueue }],
        exports: [SyncScheduler, SyncRunner, OrderIngestService, ConversationIngestService, ListingIngestService],
      };
    }
    return {
      module: SyncModule,
      imports: [
        BullModule.forRoot({ connection: redisConnection(opts.redisUrl), prefix: 'vipuro' }),
        BullModule.registerQueue({ name: SYNC_QUEUE }),
      ],
      providers: [...core, BullSyncQueue, { provide: SyncQueue, useExisting: BullSyncQueue }, ...(opts.workers ? [SyncProcessor] : [])],
      exports: [SyncScheduler, SyncRunner, OrderIngestService, ConversationIngestService, ListingIngestService],
    };
  }
}
