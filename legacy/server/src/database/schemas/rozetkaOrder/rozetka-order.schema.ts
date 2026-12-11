import * as _ from 'lodash';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Model, Schema as MongooseSchema, Types } from 'mongoose';
import { HttpException, HttpStatus, Logger, Type } from '@nestjs/common';
import {
  RozetkaOrderSub,
  RozetkaOrderSubSchema,
} from './rozetka-order-sub.schema';
import {
  RozetkaOrderProduct,
  RozetkaOrderProductSchema,
} from './rozetka-order-product.schema';
import {
  RozetkaMicrotronProduct,
  RozetkaMicrotronProductSchema,
} from './rozetka-microtron-product.schema';
import { ClientSession } from 'mongodb';
import { DataUtilsHelper } from '@common/helpers';

// TYPES
export type TUpdateRozetkaOrderInDB =
  | { productsToAdd: RozetkaMicrotronProduct[] }
  | { status: number };

// MONGOOSE
export type RozetkaOrderDocument = RozetkaOrder & Document;

export type RozetkaOrderModel = Model<RozetkaOrderDocument> & TStaticMethods;

@Schema({ timestamps: true, collection: 'rozetkaOrders' })
export class RozetkaOrder {
  @Prop({ type: Boolean, required: true })
  sold: boolean;

  @Prop({ type: Boolean, required: true })
  complete: boolean;

  @Prop({ type: Number, required: true })
  benefitPrice: number;

  @Prop({ type: RozetkaOrderSubSchema, required: true })
  order: RozetkaOrderSub;

  @Prop({ type: [RozetkaOrderProductSchema], required: true })
  orderProducts: RozetkaOrderProduct[];

  @Prop({ type: [RozetkaMicrotronProductSchema], required: true })
  microtronProducts: RozetkaMicrotronProduct[];
}

export const RozetkaOrderSchema = SchemaFactory.createForClass(
  RozetkaOrder,
) as unknown as MongooseSchema<Type<RozetkaOrder>, RozetkaOrderModel>;

// CUSTOM TYPES
type TStaticMethods = {
  getAllOrders: (
    this: RozetkaOrderModel,
    session?: ClientSession | null,
  ) => Promise<RozetkaOrderDocument[]>;
  getIncompleteOrders: (
    this: RozetkaOrderModel,
    session?: ClientSession | null,
  ) => Promise<RozetkaOrderDocument[]>;
  addOrder: (
    this: RozetkaOrderModel,
    rozetkaOrderData: any, // Raw rozetka order object
    session?: ClientSession | null,
  ) => Promise<RozetkaOrderDocument>;
  updateOrder: (
    this: RozetkaOrderModel,
    rozetkaOrderId: Types.ObjectId,
    rozetkaOrderData: TUpdateRozetkaOrderInDB,
    session?: ClientSession | null,
  ) => Promise<RozetkaOrderDocument>;
};

// STATIC METHODS IMPLEMENTATION

const rozetkaOrderLogger = new Logger('RozetkaOrderModel');
const dataUtilHelper = new DataUtilsHelper();

RozetkaOrderSchema.statics.getAllOrders = async function (session) {
  return this.find().session(session).exec();
} as TStaticMethods['getAllOrders'];

RozetkaOrderSchema.statics.getIncompleteOrders = async function (session) {
  return this.find({ complete: false }).session(session).exec();
} as TStaticMethods['getIncompleteOrders'];

RozetkaOrderSchema.statics.addOrder = async function (rozetkaOrderData, session) {
  rozetkaOrderLogger.debug('Process add Rozetka Order:', {
    id: rozetkaOrderData.id,
    price: rozetkaOrderData.amount,
    clientName: rozetkaOrderData.user_title,
    productsCount: (rozetkaOrderData.purchases || []).length,
  });

  // Rozetka status codes:
  // e.g. 1 = new, 2 = in progress, 3 = delivery, 4 = complete/received/paid, etc.
  // Sold represents states that are completed successfully
  const sold = [4, 5].includes(rozetkaOrderData.status);

  const order = {
    externalId: rozetkaOrderData.id,
    status: rozetkaOrderData.status,
    clientName: rozetkaOrderData.user_title,
    clientPhone: rozetkaOrderData.contact_phone,
    totalPrice: Number(rozetkaOrderData.amount),
    createdAt: new Date(rozetkaOrderData.created),
  };

  const orderProducts = (rozetkaOrderData.purchases || []).map((product) => ({
    externalId: product.id,
    internalId: null, // to match with our internal products later
    name: product.name,
    hash: dataUtilHelper.getSHA256(product.name),
    quantity: product.quantity,
    price: Number(product.price),
    totalPrice: Number(product.cost),
  }));

  const rozetkaOrder = new this({
    sold: sold,
    complete: false,
    benefitPrice: 0,
    order: order,
    orderProducts: orderProducts,
    microtronProducts: [],
  });
  await rozetkaOrder.save({ session });

  rozetkaOrderLogger.debug('Rozetka Order saved:', {
    rozetkaOrderId: rozetkaOrder._id,
  });

  return rozetkaOrder;
} as TStaticMethods['addOrder'];

RozetkaOrderSchema.statics.updateOrder = async function (
  rozetkaOrderId,
  data,
  session,
) {
  rozetkaOrderLogger.debug('Process update Rozetka Order:', {
    rozetkaOrderId,
    data,
  });

  rozetkaOrderLogger.debug('Load old Rozetka Order version');
  const oldRozetkaOrder = await this.findById(rozetkaOrderId).session(session).exec();
  if (!oldRozetkaOrder) {
    throw new HttpException('Rozetka Order not found', HttpStatus.NOT_FOUND);
  }

  // 1. STATUS CASE
  if ('status' in data) {
    const updatedRozetkaOrder = await this.findOneAndUpdate(
      {
        _id: rozetkaOrderId,
      },
      {
        $set: {
          sold: [4, 5].includes(data.status),
          'order.status': data.status,
        },
      },
      {
        returnOriginal: false,
      },
    )
      .session(session)
      .exec();

    rozetkaOrderLogger.debug('Rozetka Order updated:', {
      id: rozetkaOrderId,
    });

    return updatedRozetkaOrder;
  }

  // 2. PRODUCTS TO ADD CASE
  if ('productsToAdd' in data) {
    const isComplete =
      oldRozetkaOrder.microtronProducts.length + data.productsToAdd.length >=
      oldRozetkaOrder.orderProducts.length;

    let benefitPrice = 0;
    if (isComplete) {
      const benefit =
        oldRozetkaOrder.order.totalPrice -
        _.reduce(
          [...oldRozetkaOrder.microtronProducts, ...data.productsToAdd],
          (acc, product) => acc + product.price * product.saleQuantity,
          0,
        );

      benefitPrice = Number(benefit.toFixed(3));
    }

    const updatedRozetkaOrder = await this.findOneAndUpdate(
      {
        _id: rozetkaOrderId,
      },
      {
        $set: {
          benefitPrice,
          complete: isComplete,
        },
        $push: {
          microtronProducts: data.productsToAdd,
        },
      },
      {
        returnOriginal: false,
      },
    )
      .session(session)
      .exec();

    rozetkaOrderLogger.debug('Rozetka Order updated:', {
      id: rozetkaOrderId,
    });

    return updatedRozetkaOrder;
  }
} as TStaticMethods['updateOrder'];
