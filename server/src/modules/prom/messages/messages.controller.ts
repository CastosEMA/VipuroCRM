import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseFilters,
  UseInterceptors,
} from '@nestjs/common';
import { PromExceptionFilter } from '@common/filters';
import { LoggingInterceptor } from '@common/interceptors';
import { Auth, CurrentUser } from '@common/decorators';
import { UserRole, UserDocument } from '@schemas/user';
import { CompanyService } from '../../company/company.service';
import { ShopService } from '../../shop/shop.service';
import { PromMessagesService } from './messages.service';
import { GetMessagesListDto } from './dto/get-messages-list.dto';
import { SetMessageStatusDto } from './dto/set-message-status.dto';
import { ReplyMessageDto } from './dto/reply-message.dto';
import { GetChatMessagesHistoryDto } from './dto/get-chat-messages-history.dto';
import { SendChatMessageDto } from './dto/send-chat-message.dto';
import {
  BadRequestException,
} from '@nestjs/common';

async function getTokenOrThrow(
  user: UserDocument,
  companyService: CompanyService,
  shopService?: ShopService,
  shopId?: string,
): Promise<string> {
  if (!user.companyId) throw new BadRequestException('No company assigned to user');

  if (shopId && shopService) {
    const shop = await shopService.findByIdAndCompany(shopId, user.companyId);
    if (!shop?.credentials?.token) throw new BadRequestException('Prom token not configured for this shop.');
    return shop.credentials.token;
  }

  if (shopService) {
    const shops = await shopService.findActivePromShopsWithTokens(user.companyId);
    if (shops.length > 0 && shops[0].credentials?.token) {
      return shops[0].credentials.token;
    }
  }

  const company = await companyService.findById(user.companyId);
  if (!company?.promToken) throw new BadRequestException('Prom token not configured. Please add it in Settings.');
  return company.promToken;
}

@Controller('/prom/messages')
@UseFilters(PromExceptionFilter)
@UseInterceptors(LoggingInterceptor)
export class PromMessagesController {
  constructor(
    private readonly promMessagesService: PromMessagesService,
    private readonly companyService: CompanyService,
    private readonly shopService: ShopService,
  ) {}

  // ==================== MESSAGES ====================

  @Get('/list')
  @HttpCode(200)
  @Auth(UserRole.General)
  async getMessagesList(
    @CurrentUser() user: UserDocument,
    @Query() query: GetMessagesListDto,
  ) {
    const token = await getTokenOrThrow(user, this.companyService);
    return this.promMessagesService.getMessagesList(token, query);
  }

  @Get('/:id')
  @HttpCode(200)
  @Auth(UserRole.General)
  async getMessageById(
    @CurrentUser() user: UserDocument,
    @Param('id') id: string,
  ) {
    const token = await getTokenOrThrow(user, this.companyService);
    return this.promMessagesService.getMessageById(token, Number(id));
  }

  @Post('/set-status')
  @HttpCode(200)
  @Auth(UserRole.General)
  async setMessageStatus(
    @CurrentUser() user: UserDocument,
    @Body() dto: SetMessageStatusDto,
  ) {
    const token = await getTokenOrThrow(user, this.companyService);
    return this.promMessagesService.setMessageStatus(token, dto);
  }

  @Post('/reply')
  @HttpCode(200)
  @Auth(UserRole.General)
  async replyToMessage(
    @CurrentUser() user: UserDocument,
    @Body() dto: ReplyMessageDto,
  ) {
    const token = await getTokenOrThrow(user, this.companyService);
    return this.promMessagesService.replyToMessage(token, dto);
  }

  // ==================== CHAT ====================

  @Get('/chat/rooms')
  @HttpCode(200)
  @Auth(UserRole.General)
  async getChatRooms(
    @CurrentUser() user: UserDocument,
    @Query('status') status?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
    @Query('sort') sort?: string,
  ) {
    const shops = await this.shopService.findActivePromShopsWithTokens(user.companyId);
    
    // If no shops found, try legacy company token
    if (shops.length === 0) {
      const token = await getTokenOrThrow(user, this.companyService, this.shopService);
      return this.promMessagesService.getChatRooms(token, {
        status,
        limit: limit ? Number(limit) : undefined,
        offset: offset ? Number(offset) : undefined,
        sort,
      });
    }

    let allRooms = [];
    for (const shop of shops) {
      if (!shop.credentials?.token) continue;
      try {
        const data = await this.promMessagesService.getChatRooms(shop.credentials.token, {
          status,
          limit: limit ? Number(limit) : undefined,
          offset: offset ? Number(offset) : undefined,
          sort,
        });
        const rooms = data?.data?.rooms || data?.rooms || [];
        // Inject shop metadata into each room
        const annotatedRooms = rooms.map(r => ({
          ...r,
          shopId: shop._id.toString(),
          shopName: shop.name
        }));
        allRooms = allRooms.concat(annotatedRooms);
      } catch (err) {
        // Silently skip failed shops, or log them
        console.error(`Failed to fetch chat rooms for shop ${shop.name}:`, err.message);
      }
    }

    // Sort combined rooms by date_sent or updated_at (newest first)
    allRooms.sort((a, b) => {
      const dA = new Date(a.date_sent || a.updated_at).getTime();
      const dB = new Date(b.date_sent || b.updated_at).getTime();
      return dB - dA;
    });

    return { rooms: allRooms };
  }

  @Get('/chat/history')
  @HttpCode(200)
  @Auth(UserRole.General)
  async getChatHistory(
    @CurrentUser() user: UserDocument,
    @Query() query: GetChatMessagesHistoryDto,
  ) {
    const token = await getTokenOrThrow(user, this.companyService, this.shopService, query.shopId);
    return this.promMessagesService.getChatMessagesHistory(token, query);
  }

  @Post('/chat/send')
  @HttpCode(200)
  @Auth(UserRole.General)
  async sendChatMessage(
    @CurrentUser() user: UserDocument,
    @Body() dto: SendChatMessageDto,
  ) {
    const token = await getTokenOrThrow(user, this.companyService, this.shopService, dto.shopId);
    return this.promMessagesService.sendChatMessage(token, dto);
  }
}
