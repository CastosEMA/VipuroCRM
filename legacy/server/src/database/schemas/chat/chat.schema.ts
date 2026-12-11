import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Model, Schema as MongooseSchema, SchemaTypes, Types } from 'mongoose';
import { Type } from '@nestjs/common';

export type ChatDocument = Chat & Document;
export type ChatModel = Model<ChatDocument>;

@Schema({ timestamps: true, collection: 'chats' })
export class Chat {
  @Prop({ type: SchemaTypes.ObjectId, ref: 'Company', required: true, index: true })
  companyId: Types.ObjectId;

  @Prop({ type: SchemaTypes.ObjectId, ref: 'Shop', required: true, index: true })
  shopId: Types.ObjectId;

  @Prop({ type: String, required: true })
  externalChatId: string;

  @Prop({ type: String, required: true })
  customerName: string;

  @Prop({ type: String })
  customerPhone?: string;

  @Prop({ type: String })
  customerAvatar?: string;

  @Prop({ type: String })
  lastMessageText?: string;

  @Prop({ type: Date })
  lastMessageAt?: Date;

  @Prop({ type: Number, default: 0 })
  unreadCount: number;
}

export const ChatSchema = SchemaFactory.createForClass(Chat) as unknown as MongooseSchema<Type<Chat>, ChatModel>;

ChatSchema.index({ shopId: 1, externalChatId: 1 }, { unique: true });
