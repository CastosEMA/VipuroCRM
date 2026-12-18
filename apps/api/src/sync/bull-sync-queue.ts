import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';
import type { SyncKind } from '../generated/prisma/enums.js';
import { SYNC_QUEUE, type SyncJobData } from './sync.constants.js';
import { SyncQueue } from './sync-queue.js';

const schedulerId = (shopId: string, kind: SyncKind) => `shop__${shopId}__${kind}`;

@Injectable()
export class BullSyncQueue extends SyncQueue {
  constructor(@InjectQueue(SYNC_QUEUE) private readonly queue: Queue<SyncJobData>) {
    super();
  }

  async upsertSchedule(shopId: string, kind: SyncKind, everyMs: number) {
    await this.queue.upsertJobScheduler(
      schedulerId(shopId, kind),
      { every: everyMs },
      { name: `sync:${kind}`, data: { shopId, kind }, opts: { removeOnComplete: 100, removeOnFail: 500 } },
    );
  }

  async removeSchedule(shopId: string, kind: SyncKind) {
    await this.queue.removeJobScheduler(schedulerId(shopId, kind));
  }

  /** Deduplicated while a manual job for the same shop/kind is still pending. */
  async enqueueNow(shopId: string, kind: SyncKind) {
    await this.queue.add(`sync:${kind}`, { shopId, kind, manual: true }, { jobId: `manual__${shopId}__${kind}`, removeOnComplete: true, removeOnFail: 100 });
  }
}
