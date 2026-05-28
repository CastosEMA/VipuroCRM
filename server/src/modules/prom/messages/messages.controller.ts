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
): Promise<string> {
  if (!user.companyId) throw new BadRequestException('No company assigned to user');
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
    const token = await getTokenOrThrow(user, this.companyService);
    return this.promMessagesService.getChatRooms(token, {
      status,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
      sort,
    });
  }

  @Get('/chat/history')
  @HttpCode(200)
  @Auth(UserRole.General)
  async getChatHistory(
    @CurrentUser() user: UserDocument,
    @Query() query: GetChatMessagesHistoryDto,
  ) {
    const token = await getTokenOrThrow(user, this.companyService);
    return this.promMessagesService.getChatMessagesHistory(token, query);
  }

  @Post('/chat/send')
  @HttpCode(200)
  @Auth(UserRole.General)
  async sendChatMessage(
    @CurrentUser() user: UserDocument,
    @Body() dto: SendChatMessageDto,
  ) {
    const token = await getTokenOrThrow(user, this.companyService);
    return this.promMessagesService.sendChatMessage(token, dto);
  }
}
