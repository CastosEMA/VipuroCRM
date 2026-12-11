import * as _ from 'lodash';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { DataUtilsHelper, TimeHelper } from '@common/helpers';
import { InjectModel } from '@nestjs/mongoose';
import { Product, ProductModel } from '@schemas/product';
import { RozetkaService } from '../../rozetka/rozetka.service';
import { MicrotronProductsService } from '../../microtron/products/products.service';
import {
  Product as LibMicrotronProduct,
  Types as MicrotronTypes,
} from '@lib/microtron';
import { ClientSession } from 'mongodb';
import { MicrotronCoursesService } from '../../microtron/courses/courses.service';
import { Types } from 'mongoose';
import {
  RozetkaOrder,
  RozetkaOrderDocument,
  RozetkaOrderModel,
} from '@schemas/rozetkaOrder';
import { TArray } from '@custom-types';
import { Category, CategoryModel } from '@schemas/category';
import { TUpdateRozetkaOrderInDB } from '@schemas/rozetkaOrder/rozetka-order.schema';

export interface IChangeRozetkaOrdersActions {
  rozetkaOrdersToAdd: any[];
  rozetkaOrdersToUpdate: Array<TArray.Pair<Types.ObjectId, TUpdateRozetkaOrderInDB>>;
}

export interface ISyncRozetkaOrdersResult {
  added: RozetkaOrderDocument[];
  updated: RozetkaOrderDocument[];
}

@Injectable()
export class SyncRozetkaOrdersService implements OnModuleInit {
  private readonly logger = new Logger(this.constructor.name);
  private microtronProductsService: MicrotronProductsService;

  constructor(
    private configService: ConfigService,
    private rozetkaService: RozetkaService,
    private microtronCoursesService: MicrotronCoursesService,
    private dataUtilsHelper: DataUtilsHelper,
    private timeHelper: TimeHelper,
    @InjectModel(Category.name)
    private categoryModel: CategoryModel,
    @InjectModel(Product.name)
    private productModel: ProductModel,
    @InjectModel(RozetkaOrder.name)
    private rozetkaOrderModel: RozetkaOrderModel,
    private moduleRef: ModuleRef,
  ) {}

  async onModuleInit() {
    this.microtronProductsService = await this.moduleRef.create(
      MicrotronProductsService,
    );

    this.microtronProductsService
      .setToken(this.configService.get('microtron.rawToken'))
      .setDefaultProductAPIOptions({ lang: MicrotronTypes.Lang.RU })
      .setValidProductConfig({
        checkMinPrice: (v) => v > 0,
        checkMinQuantity: (v) => v >= 0,
      });
  }

  // UTILITIES PART
  public async addRozetkaOrdersToDB(
    rozetkaOrders: any[],
    session?: ClientSession | null,
  ) {
    this.logger.debug('Start loading Rozetka Orders to DB', {
      count: rozetkaOrders.length,
    });

    const addedRozetkaOrders: RozetkaOrderDocument[] = [];
    for (const rozetkaOrder of rozetkaOrders) {
      const addedRozetkaOrder = await this.rozetkaOrderModel.addOrder(
        rozetkaOrder,
        session,
      );
      addedRozetkaOrders.push(addedRozetkaOrder);
    }

    this.logger.debug('Loaded Rozetka Orders to DB:', {
      count: addedRozetkaOrders.length,
    });

    return addedRozetkaOrders;
  }

  public async updateRozetkaOrdersInDB(
    rozetkaOrderWithData: IChangeRozetkaOrdersActions['rozetkaOrdersToUpdate'],
    session?: ClientSession | null,
  ) {
    this.logger.debug('Update Rozetka Orders in DB:', {
      ids: _.map(rozetkaOrderWithData, (rozetkaOrderData) => rozetkaOrderData[0]._id),
      count: rozetkaOrderWithData.length,
    });

    const updatedRozetkaOrders: RozetkaOrderDocument[] = [];
    for (const [rozetkaOrder, data] of rozetkaOrderWithData) {
      const updatedRozetkaOrder = await this.rozetkaOrderModel.updateOrder(
        rozetkaOrder._id,
        data,
        session,
      );
      updatedRozetkaOrders.push(updatedRozetkaOrder);
    }

    return updatedRozetkaOrders;
  }

  public async getNewMicrotronProductsByRozetkaOrder(
    microtronProducts: LibMicrotronProduct.IProductFull[],
    rozetkaOrder: RozetkaOrderDocument,
    session?: ClientSession | null,
  ) {
    this.logger.debug('Find new Microtron Products for Rozetka Order:', {
      orderId: rozetkaOrder._id,
      clientName: rozetkaOrder.order.clientName,
    });

    // Try to match internal IDs first if not set
    for (const orderProduct of rozetkaOrder.orderProducts) {
      if (!orderProduct.internalId) {
        // Try name matching or check SKU if it looks like ObjectId
        const foundProduct = await this.productModel
          .findOne({
            $or: [
              { name: orderProduct.name },
              { name: { $regex: new RegExp(_.escapeRegExp(orderProduct.name), 'i') } },
            ],
          })
          .session(session)
          .exec();

        if (foundProduct) {
          orderProduct.internalId = foundProduct._id;
          await rozetkaOrder.save({ session });
        }
      }
    }

    const productsToSearch = _.filter(
      rozetkaOrder.orderProducts,
      (orderProduct) => {
        return (
          Boolean(orderProduct.internalId) &&
          !_.find(
            rozetkaOrder.microtronProducts,
            (microtronProduct) =>
              microtronProduct.internalId.toString() ===
              orderProduct.internalId.toString(),
          )
        );
      },
    );

    if (_.isEmpty(productsToSearch)) return [];

    const productsFromDB = await this.productModel
      .find({
        _id: { $in: _.map(productsToSearch, 'internalId') },
      })
      .session(session)
      .exec();

    if (_.isEmpty(productsFromDB)) return [];

    const { intersection } = this.dataUtilsHelper.getDiff(
      _.map(microtronProducts, (p) => Number(p.id)).filter((id) => !Number.isNaN(id)),
      _.map(productsFromDB, (p) => Number(p.microtronId)).filter((id) => !Number.isNaN(id)),
    );

    if (_.isEmpty(intersection)) return [];

    const microtronProductsMap = new Map(
      _.map(microtronProducts, (product) => [product.id, product]),
    );
    const productFromDBMap = new Map(
      _.map(productsFromDB, (product) => [product.microtronId, product]),
    );
    const productsToSearchMap = new Map(
      _.map(productsToSearch, (product) => [
        product.internalId.toString(),
        product,
      ]),
    );

    const productsToAdd = await Promise.all(
      _.map(intersection, async (productMicrotronId) => {
        const microtronProduct = microtronProductsMap.get(productMicrotronId);
        const dbProduct = productFromDBMap.get(productMicrotronId);
        const rozetkaOrderProduct = productsToSearchMap.get(dbProduct._id.toString());

        const category = await this.categoryModel.getCategoryByMicrotronId(
          microtronProduct.categoryId,
          session,
        );

        const course =
          microtronProduct.currency === MicrotronTypes.Currency.UAH
            ? 1
            : category.course;

        const rawPrice = this.productModel.getProductPrice(microtronProduct);
        const price = rawPrice * course;

        return {
          externalId: microtronProduct.id,
          internalId: dbProduct._id,
          name: microtronProduct.name,
          hash: this.dataUtilsHelper.getSHA256(microtronProduct.name.trim()),
          currency: microtronProduct.currency,
          rawPrice: rawPrice,
          price: price,
          saleQuantity: rozetkaOrderProduct.quantity,
          url: microtronProduct.url,
          categoryId: microtronProduct.categoryId,
          categoryCourse: category.course,
          categoryMarkup: category.markup,
          internalCategoryId: category._id,
        };
      }),
    );

    return productsToAdd;
  }

  public async getChangeRozetkaOrderProductsActions(
    session?: ClientSession | null,
  ) {
    const result: IChangeRozetkaOrdersActions = {
      rozetkaOrdersToAdd: [],
      rozetkaOrdersToUpdate: [],
    };

    const microtronProducts = _.flattenDeep(
      Object.values(
        await this.microtronProductsService.getAllProductsBySavedCategories(true),
      ),
    );

    const incompleteRozetkaOrders = await this.rozetkaOrderModel.getIncompleteOrders(
      session,
    );
    if (_.isEmpty(incompleteRozetkaOrders)) {
      this.logger.debug(`Didn't find incomplete Rozetka Orders`);
      return result;
    }

    await Promise.all(
      _.map(incompleteRozetkaOrders, async (rozetkaOrder) => {
        const productsToAdd = await this.getNewMicrotronProductsByRozetkaOrder(
          microtronProducts,
          rozetkaOrder,
          session,
        );
        if (_.isEmpty(productsToAdd)) return;

        result.rozetkaOrdersToUpdate.push([
          rozetkaOrder._id,
          {
            productsToAdd,
          },
        ]);
      }),
    );

    return result;
  }

  public async getChangeRozetkaOrdersActions(
    session?: ClientSession | null,
  ) {
    const result: IChangeRozetkaOrdersActions = {
      rozetkaOrdersToAdd: [],
      rozetkaOrdersToUpdate: [],
    };

    // Sync orders from Rozetka created in the last 7 days
    const d = new Date();
    d.setDate(d.getDate() - 7);
    const createdFrom = d.toISOString().split('T')[0];

    this.logger.debug(`Fetching Rozetka orders from date: ${createdFrom}`);

    let rozetkaOrdersResponse;
    try {
      rozetkaOrdersResponse = await this.rozetkaService.getOrdersList({
        created_from: createdFrom,
        limit: 100,
      });
    } catch (e) {
      this.logger.warn(`Failed to fetch orders from Rozetka API: ${e.message}`);
      return result;
    }

    // Rozetka API search might return a wrapper object containing orders list
    const rozetkaOrders = rozetkaOrdersResponse?.orders || [];
    if (_.isEmpty(rozetkaOrders)) {
      this.logger.debug('No recent orders found on Rozetka');
      return result;
    }

    const rozetkaOrdersMap = new Map(
      _.map(rozetkaOrders, (order) => [order.id, order]),
    );

    const rozetkaOrdersFromDB = await this.rozetkaOrderModel.getAllOrders(session);
    const rozetkaOrdersFromDBMap = new Map(
      _.map(rozetkaOrdersFromDB, (order) => [
        order.order.externalId,
        order,
      ]),
    );

    const { added: addedOrderIds, intersection: orderIds } =
      this.dataUtilsHelper.getDiff(
        _.map(rozetkaOrders, 'id'),
        _.map(rozetkaOrdersFromDB, (order) => order.order.externalId),
      );

    if (!_.isEmpty(addedOrderIds)) {
      result.rozetkaOrdersToAdd = _.map(addedOrderIds, (orderId) =>
        rozetkaOrdersMap.get(orderId),
      );

      this.logger.debug('Found Rozetka Orders to add to DB:', {
        count: result.rozetkaOrdersToAdd.length,
      });
    }

    if (!_.isEmpty(orderIds)) {
      result.rozetkaOrdersToUpdate = _.compact(
        _.map(orderIds, (orderId) => {
          const orderFromRozetka = rozetkaOrdersMap.get(orderId);
          const orderFromDB = rozetkaOrdersFromDBMap.get(orderId);

          const isEqual = _.isEqual(
            orderFromRozetka.status,
            orderFromDB.order.status,
          );
          if (isEqual) return null;

          return [
            orderFromDB._id,
            {
              status: orderFromRozetka.status,
            },
          ];
        }),
      );

      this.logger.debug('Found Rozetka Orders to update in DB:', {
        count: result.rozetkaOrdersToUpdate.length,
      });
    }

    return result;
  }

  public async makeRozetkaOrdersChangeActions(
    data: Partial<IChangeRozetkaOrdersActions>,
    session?: ClientSession | null,
  ) {
    const result: ISyncRozetkaOrdersResult = {
      added: [],
      updated: [],
    };

    if (_.every(Object.values(data), (ids) => _.isEmpty(ids))) {
      this.logger.debug('Nothing for make Rozetka Orders changes');
      return result;
    }

    const { rozetkaOrdersToAdd, rozetkaOrdersToUpdate } = data;

    if (!_.isEmpty(rozetkaOrdersToAdd)) {
      result.added = await this.addRozetkaOrdersToDB(rozetkaOrdersToAdd, session);
    }

    if (!_.isEmpty(rozetkaOrdersToUpdate)) {
      result.updated = await this.updateRozetkaOrdersInDB(
        rozetkaOrdersToUpdate,
        session,
      );
    }

    return result;
  }

  // MAIN PART
  async syncRozetkaOrders(session?: ClientSession | null) {
    this.logger.log('Starting Rozetka Orders synchronization pipeline...');
    const changeRozetkaOrdersActions = await this.getChangeRozetkaOrdersActions(session);
    const mainResult = await this.makeRozetkaOrdersChangeActions(
      changeRozetkaOrdersActions,
      session,
    );

    const changeRozetkaOrderProductsActions =
      await this.getChangeRozetkaOrderProductsActions(session);
    const productsResult = await this.makeRozetkaOrdersChangeActions(
      changeRozetkaOrderProductsActions,
      session,
    );

    this.logger.log('Rozetka Orders synchronization finished successfully.');
    return {
      mainResult,
      productsResult,
    };
  }
}
