import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import type { z } from 'zod';
import { Auth } from '../auth/decorators.js';
import type { AuthContext } from '../auth/auth.types.js';
import { ZodPipe } from '../common/zod.js';
import { OrdersService } from './orders.service.js';
import { changeStatusBody, codPaidBody, listOrdersQuery, noteBody, trackingBody, updateOrderBody, type ListOrdersQuery } from './orders.schemas.js';

@Controller('orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get()
  list(@Auth() auth: AuthContext, @Query(new ZodPipe(listOrdersQuery)) q: ListOrdersQuery) {
    return this.orders.list(auth.organizationId, q);
  }

  @Get('meta')
  meta() {
    return this.orders.meta();
  }

  @Get(':id')
  get(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.get(auth.organizationId, id);
  }

  @Post(':id/status')
  changeStatus(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(changeStatusBody)) body: z.infer<typeof changeStatusBody>) {
    return this.orders.changeStatus(auth, id, body);
  }

  @Post(':id/tracking')
  tracking(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(trackingBody)) body: z.infer<typeof trackingBody>) {
    return this.orders.setTracking(auth, id, body);
  }

  @Post(':id/notes')
  note(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(noteBody)) body: z.infer<typeof noteBody>) {
    return this.orders.addNote(auth, id, body.text);
  }

  /** The seller says the cash on delivery is in, or takes that back. */
  @Post(':id/cod-paid')
  codPaid(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(codPaidBody)) body: z.infer<typeof codPaidBody>) {
    return this.orders.markCodPaid(auth, id, body.paid);
  }

  @Patch(':id')
  update(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateOrderBody)) body: z.infer<typeof updateOrderBody>) {
    return this.orders.update(auth, id, body);
  }
}
