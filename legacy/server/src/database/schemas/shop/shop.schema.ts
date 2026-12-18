import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Model, Schema as MongooseSchema, SchemaTypes, Types } from 'mongoose';
import { Type } from '@nestjs/common';
import { MarketplaceType } from './marketplace-type.enum';

export type ShopDocument = Shop & Document;
export type ShopModel = Model<ShopDocument>;

@Schema({ timestamps: true, collection: 'shops' })
export class Shop {
  @Prop({ type: SchemaTypes.ObjectId, ref: 'Company', required: true, index: true })
  companyId: Types.ObjectId;

  @Prop({ type: String, required: true })
  name: string;

  @Prop({ type: String, enum: Object.values(MarketplaceType), required: true })
  marketplace: MarketplaceType;

  @Prop({ type: Boolean, default: true })
  isActive: boolean;

  @Prop({ type: SchemaTypes.Mixed, default: {} })
  credentials: Record<string, any>;

  @Prop({ type: SchemaTypes.Mixed, default: {} })
  settings: Record<string, any>;
}

export const ShopSchema = SchemaFactory.createForClass(Shop) as unknown as MongooseSchema<Type<Shop>, ShopModel>;
