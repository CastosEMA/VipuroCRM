import { Type } from '@nestjs/common';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Model, Schema as MongooseSchema, Types } from 'mongoose';
import { CompanySubscriptionStatus } from './company-subscription-status.enum';

export type CompanyDocument = Company & Document;
export type CompanyModel = Model<CompanyDocument> & TStaticMethods;

@Schema({ timestamps: true, collection: 'companies' })
export class Company {
  @Prop({ type: String, required: true })
  name: string;

  // Підписка
  @Prop({
    type: String,
    enum: Object.values(CompanySubscriptionStatus),
    default: CompanySubscriptionStatus.Trial,
  })
  subscriptionStatus: CompanySubscriptionStatus;

  @Prop({ type: Date, default: () => new Date(Date.now() + 14 * 24 * 60 * 60 * 1000) })
  subscriptionEndDate: Date;

  @Prop({ type: Number, default: 5 })
  maxUsers: number;

  // Інтеграції компанії
  @Prop({ type: String })
  telegramBotToken?: string;

  @Prop({ type: String })
  telegramBotName?: string;

  @Prop({ type: String })
  novaPoshtaToken?: string;

  @Prop({ type: String })
  promToken?: string;

  @Prop({ type: String })
  rozetkaUsername?: string;

  @Prop({ type: String })
  rozetkaPassword?: string;
}

export const CompanySchema = SchemaFactory.createForClass(
  Company,
) as unknown as MongooseSchema<Type<Company>, CompanyModel>;

// CUSTOM TYPES
type TStaticMethods = {
  findByIdOrFail: (this: CompanyModel, id: string | Types.ObjectId) => Promise<CompanyDocument>;
};

CompanySchema.statics.findByIdOrFail = async function (id) {
  const company = await this.findById(id).exec();
  if (!company) throw new Error(`Company not found: ${id}`);
  return company;
} as TStaticMethods['findByIdOrFail'];
