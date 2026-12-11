import type { SyncKind } from '../generated/prisma/enums.js';

/**
 * Port for scheduling sync jobs. BullMQ in production; an in-process
 * implementation for local development without Redis and for tests.
 */
export abstract class SyncQueue {
  abstract upsertSchedule(shopId: string, kind: SyncKind, everyMs: number): Promise<void>;
  abstract removeSchedule(shopId: string, kind: SyncKind): Promise<void>;
  abstract enqueueNow(shopId: string, kind: SyncKind): Promise<void>;
}
