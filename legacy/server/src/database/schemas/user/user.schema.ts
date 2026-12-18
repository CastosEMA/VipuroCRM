import { Type } from '@nestjs/common';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Model, Schema as MongooseSchema, Types } from 'mongoose';
import { UserRole } from '@schemas/user/user-role.enum';

// MONGOOSE
export type UserDocument = User & Document;
export type UserModel = Model<UserDocument> & TStaticMethods;

@Schema({ timestamps: true, collection: 'users' })
export class User {
  // ============ Multi-tenancy ============
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Company',
    required: true,
    index: true,
  })
  companyId: Types.ObjectId;

  // ============ Telegram ============
  @Prop({ type: Number, index: true, sparse: true })
  telegramId?: number;

  @Prop({ type: Number, index: true, sparse: true })
  chatId?: number;

  @Prop({ type: Boolean, default: false })
  hasBotAccess: boolean;

  @Prop({ type: String })
  username?: string;

  // ============ Веб-авторизація ============
  @Prop({ type: String, index: true, sparse: true })
  email?: string;

  @Prop({ type: String, select: false })
  passwordHash?: string;

  // ============ Профіль ============
  @Prop({ type: String, required: true })
  name: string;

  @Prop({
    type: String,
    required: true,
    enum: [...Object.values(UserRole)],
    default: UserRole.Sales,
  })
  role: UserRole;

  @Prop({ type: Boolean, default: true })
  isActive: boolean;
}

export const UserSchema = SchemaFactory.createForClass(
  User,
) as unknown as MongooseSchema<Type<User>, UserModel>;

// Compound indexes для продуктивності
UserSchema.index({ companyId: 1, role: 1 });
UserSchema.index({ companyId: 1, email: 1 }, { unique: true, sparse: true });
UserSchema.index({ companyId: 1, telegramId: 1 }, { sparse: true });

// CUSTOM TYPES
type TStaticMethods = {
  getAllUsers: (this: UserModel) => Promise<UserDocument[]>;
  getByCompany: (this: UserModel, companyId: Types.ObjectId) => Promise<UserDocument[]>;
  getByTelegram: (this: UserModel, telegramId: number) => Promise<UserDocument | null>;
  getUserByRole: (this: UserModel, role: UserRole, companyId?: Types.ObjectId) => Promise<UserDocument | null>;
  getAdmin: (this: UserModel, companyId?: Types.ObjectId) => Promise<UserDocument | null>;
  getProvider: (this: UserModel, companyId?: Types.ObjectId) => Promise<UserDocument | null>;
  getSales: (this: UserModel, companyId?: Types.ObjectId) => Promise<UserDocument | null>;
  getByEmail: (this: UserModel, email: string, companyId: Types.ObjectId) => Promise<UserDocument | null>;
};

UserSchema.statics.getAllUsers = async function () {
  return this.find().exec();
} as TStaticMethods['getAllUsers'];

UserSchema.statics.getByCompany = async function (companyId) {
  return this.find({ companyId }).exec();
} as TStaticMethods['getByCompany'];

UserSchema.statics.getByTelegram = async function (telegramId) {
  return this.findOne({ telegramId }).exec();
} as TStaticMethods['getByTelegram'];

UserSchema.statics.getUserByRole = async function (role, companyId?) {
  const filter: any = { role };
  if (companyId) filter.companyId = companyId;
  return this.findOne(filter).exec();
} as TStaticMethods['getUserByRole'];

UserSchema.statics.getAdmin = async function (companyId?) {
  return this.getUserByRole(UserRole.Admin, companyId);
} as TStaticMethods['getAdmin'];

UserSchema.statics.getProvider = async function (companyId?) {
  return this.getUserByRole(UserRole.Provider, companyId);
} as TStaticMethods['getProvider'];

UserSchema.statics.getSales = async function (companyId?) {
  return this.getUserByRole(UserRole.Sales, companyId);
} as TStaticMethods['getSales'];

UserSchema.statics.getByEmail = async function (email, companyId) {
  return this.findOne({ email, companyId }).select('+passwordHash').exec();
} as TStaticMethods['getByEmail'];
