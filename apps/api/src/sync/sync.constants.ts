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

/** Key in Shop.syncState: orders placed since this moment are loaded. */
export const HISTORY_KEY = 'ORDERS_HISTORY';
export const HISTORY_STEP_DAYS = 30;
/** One run spends about this long on old orders, so new ones never wait for them. */
export const HISTORY_BUDGET_MS = 60_000;
