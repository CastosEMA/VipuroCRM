import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Model, Schema as MongooseSchema, SchemaTypes, Types } from 'mongoose';
import { Type } from '@nestjs/common';

export type ProductListingDocument = ProductListing & Document;
export type ProductListingModel = Model<ProductListingDocument>;

@Schema({ timestamps: true, collection: 'productListings' })
export class ProductListing {
  @Prop({ type: SchemaTypes.ObjectId, ref: 'Company', required: true, index: true })
  companyId: Types.ObjectId;

  @Prop({ type: SchemaTypes.ObjectId, ref: 'Product', required: true, index: true })
  productId: Types.ObjectId;

  @Prop({ type: SchemaTypes.ObjectId, ref: 'Shop', required: true, index: true })
  shopId: Types.ObjectId;

  @Prop({ type: String, required: true })
  externalId: string;

  @Prop({ type: String })
  externalUrl?: string;

  @Prop({ type: String, enum: ['ACTIVE', 'HIDDEN', 'OUT_OF_STOCK', 'MODERATION'], default: 'ACTIVE' })
  status: string;

  @Prop({ type: Number })
  overridePrice?: number;
}

export const ProductListingSchema = SchemaFactory.createForClass(ProductListing) as unknown as MongooseSchema<Type<ProductListing>, ProductListingModel>;

// Indexes to ensure we don't duplicate listings for the same product in the same shop
ProductListingSchema.index({ shopId: 1, externalId: 1 }, { unique: true });
ProductListingSchema.index({ shopId: 1, productId: 1 }, { unique: true });
