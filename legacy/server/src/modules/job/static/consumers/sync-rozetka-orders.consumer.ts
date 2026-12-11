/*external modules*/
import {
  InjectQueue,
  OnQueueActive,
  OnQueueCompleted,
  OnQueueFailed,
  Process,
  Processor,
} from '@nestjs/bull';
import { Job, Queue } from 'bull';
import { Logger } from '@nestjs/common';
import { NotificationBotService } from '../../../telegram/crm-bot/notification/notification.service';
import { User, UserModel } from '@schemas/user';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { CommonSyncConsumer } from '../../consumers/CommonSync';
import { Connection } from 'mongoose';
import { SyncRozetkaOrdersService } from '../../../sync/rozetka/sync-rozetka-orders.service';
import {
  syncProductsName,
  TSyncProductsProcessorQueue,
} from './sync-products.consumer';

export type TSyncRozetkaOrdersProcessorData = void;
export type TSyncRozetkaOrdersProcessorQueue = Queue<TSyncRozetkaOrdersProcessorData>;

export const syncRozetkaOrdersName = 'sync-rozetka-orders' as const;

@Processor(syncRozetkaOrdersName)
export class SyncRozetkaOrdersConsumer extends CommonSyncConsumer {
  protected readonly logger = new Logger(this.constructor.name);
  protected readonly queueName = syncRozetkaOrdersName;

  constructor(
    private readonly syncRozetkaOrdersService: SyncRozetkaOrdersService,
    protected readonly notificationBotService: NotificationBotService,
    @InjectModel(User.name)
    protected readonly userModel: UserModel,
    @InjectConnection()
    protected readonly connection: Connection,
    @InjectQueue(syncProductsName)
    private syncProductsQueue: TSyncProductsProcessorQueue,
  ) {
    super(notificationBotService, userModel, connection);
  }

  protected async main(job: Job<TSyncRozetkaOrdersProcessorData>, session) {
    // START
    await this.unionLogger(job, 'Start sync rozetka orders');

    // 1. Sync
    await this.unionLogger(job, '1. Sync rozetka orders');

    const { mainResult, productsResult } =
      await this.syncRozetkaOrdersService.syncRozetkaOrders();

    await this.unionLogger(job, '1. Sync rozetka orders:', {
      main: {
        addedOrdersCount: mainResult.added.length,
        updatedOrdersCount: mainResult.updated.length,
      },
      products: {
        addedRozetkaOrderProductsCount: productsResult.added.length,
        updatedRozetkaOrderProductsCount: productsResult.updated.length,
      },
    });

    // 2. Init Job "Sync Products"
    await this.unionLogger(job, '2. Init Job "Sync Products"');

    const syncProductsJob = await this.syncProductsQueue.add(null);

    await this.unionLogger(job, '2. Job "Sync Products" initiated:', {
      id: syncProductsJob.id,
      name: syncProductsJob.queue.name,
      data: syncProductsJob.data,
    });

    // 3. Notify
    await this.unionLogger(job, '3. Notify Admin');

    await this.notifyAdmin(this.getReadableQueueName(), {
      addedOrdersCount: mainResult.added.length,
      updatedOrdersCount: mainResult.updated.length,
      initiatedQueues: [
        {
          id: syncProductsJob.id,
          name: syncProductsJob.queue.name,
        },
      ],
    });

    // 4. Result
    await this.unionLogger(job, '4. Build result');

    const result = {
      main: {
        addedOrders: mainResult.added,
        updatedOrders: mainResult.updated,
      },
      products: {
        addedRozetkaOrderProducts: productsResult.added,
        updatedRozetkaOrderProducts: productsResult.updated,
      },
      syncProductsJob: {
        id: syncProductsJob.id,
        name: syncProductsJob.queue.name,
      },
    };

    // END
    await this.unionLogger(job, 'Complete sync rozetka orders');

    return result;
  }

  @Process()
  protected async process(job: Job<TSyncRozetkaOrdersProcessorData>) {
    return super.process(job);
  }

  @OnQueueActive()
  protected onActive(job) {
    super.onActive(job);
  }

  @OnQueueCompleted()
  protected onComplete(job, result) {
    super.onComplete(job, result);
  }

  @OnQueueFailed()
  protected async onFail(job, err) {
    await super.onFail(job, err);
  }
}
