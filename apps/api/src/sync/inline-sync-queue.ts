import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import type { SyncKind } from '../generated/prisma/enums.js';
import { SyncQueue } from './sync-queue.js';
import { SyncRunner } from './sync-runner.service.js';

/** In-process scheduler: single instance only, no persistence. For dev and tests. */
@Injectable()
export class InlineSyncQueue extends SyncQueue implements OnModuleDestroy {
  private readonly logger = new Logger(InlineSyncQueue.name);
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly inFlight = new Set<string>();

  constructor(
    private readonly runner: SyncRunner,
    @Inject(ENV) private readonly env: Env,
  ) {
    super();
  }

  async upsertSchedule(shopId: string, kind: SyncKind, everyMs: number) {
    await this.removeSchedule(shopId, kind);
    if (!this.env.SYNC_WORKERS_ENABLED) return;
    const timer = setInterval(() => void this.run(shopId, kind, false), everyMs);
    timer.unref();
    this.timers.set(`${shopId}:${kind}`, timer);
  }

  async removeSchedule(shopId: string, kind: SyncKind) {
    const key = `${shopId}:${kind}`;
    clearInterval(this.timers.get(key));
    this.timers.delete(key);
  }

  async enqueueNow(shopId: string, kind: SyncKind) {
    if (!this.env.SYNC_WORKERS_ENABLED) return;
    setImmediate(() => void this.run(shopId, kind, true));
  }

  onModuleDestroy() {
    for (const t of this.timers.values()) clearInterval(t);
    this.timers.clear();
  }

  private async run(shopId: string, kind: SyncKind, manual: boolean) {
    const key = `${shopId}:${kind}`;
    if (this.inFlight.has(key)) return;
    this.inFlight.add(key);
    try {
      await this.runner.run(shopId, kind, { manual });
    } catch (err) {
      this.logger.error({ err, shopId, kind }, 'Inline sync failed');
    } finally {
      this.inFlight.delete(key);
    }
  }
}
