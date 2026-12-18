import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { SYNC_QUEUE, type SyncJobData } from './sync.constants.js';
import { SyncRunner } from './sync-runner.service.js';

@Processor(SYNC_QUEUE, { concurrency: 4 })
export class SyncProcessor extends WorkerHost {
  constructor(private readonly runner: SyncRunner) {
    super();
  }

  process(job: Job<SyncJobData>) {
    return this.runner.run(job.data.shopId, job.data.kind, { manual: job.data.manual });
  }
}
