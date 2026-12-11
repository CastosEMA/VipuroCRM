import type { SyncKind } from '../generated/prisma/enums.js';

export const SYNC_QUEUE = 'marketplace-sync';

export interface SyncJobData {
  shopId: string;
  kind: SyncKind;
  manual?: boolean;
}

/** Re-fetch window before the cursor, to absorb clock/timezone skew. Upserts make this safe. */
export const CURSOR_OVERLAP_MS = 10 * 60_000;
export const STALE_RUN_MS = 30 * 60_000;
