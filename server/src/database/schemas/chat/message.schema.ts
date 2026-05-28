import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Model, Schema as MongooseSchema, SchemaTypes, Types } from 'mongoose';
import { Type } from '@nestjs/common';

export type MessageDocument = Message & Document;
export type MessageModel = Model<MessageDocument>;

@Schema({ timestamps: true, collection: 'messages' })
export class Message {
  @Prop({ type: SchemaTypes.ObjectId, ref: 'Chat', required: true, index: true })
  chatId: Types.ObjectId;

  @Prop({ type: String, required: true })
  externalMessageId: string;

  @Prop({ type: String, enum: ['CUSTOMER', 'MANAGER', 'SYSTEM'], required: true })
  sender: string;

  @Prop({ type: String, required: true })
  text: string;

  @Prop({ type: [String], default: [] })
  attachments: string[];

  @Prop({ type: Date })
  readAt?: Date;
}

export const MessageSchema = SchemaFactory.createForClass(Message) as unknown as MongooseSchema<Type<Message>, MessageModel>;

MessageSchema.index({ chatId: 1, externalMessageId: 1 }, { unique: true });
