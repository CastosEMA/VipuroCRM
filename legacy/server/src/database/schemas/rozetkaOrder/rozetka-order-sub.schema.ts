import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type RozetkaOrderSubDocument = RozetkaOrderSub & Document;

@Schema({ _id: false, timestamps: false })
export class RozetkaOrderSub {
  @Prop({ type: Number, required: true })
  externalId: number;

  @Prop({
    type: Number,
    required: true,
  })
  status: number;

  @Prop({ type: String })
  clientName?: string;

  @Prop({ type: String })
  clientPhone?: string;

  @Prop({ type: Number, required: true })
  totalPrice: number;

  @Prop({ type: Date, required: true })
  createdAt: Date;
}

export const RozetkaOrderSubSchema = SchemaFactory.createForClass(RozetkaOrderSub);
