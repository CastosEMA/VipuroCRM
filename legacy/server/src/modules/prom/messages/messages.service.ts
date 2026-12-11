import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';
import { GetMessagesListDto } from './dto/get-messages-list.dto';
import { SetMessageStatusDto } from './dto/set-message-status.dto';
import { ReplyMessageDto } from './dto/reply-message.dto';
import { GetChatMessagesHistoryDto } from './dto/get-chat-messages-history.dto';
import { SendChatMessageDto } from './dto/send-chat-message.dto';

const PROM_API_BASE = 'https://my.prom.ua/api/v1';

@Injectable()
export class PromMessagesService {
  private readonly logger = new Logger(this.constructor.name);

  private getHeaders(token: string) {
    return {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };
  }

  // ==================== MESSAGES API ====================

  public async getMessagesList(token: string, dto: GetMessagesListDto) {
    this.logger.debug('Get messages list');
    const params: Record<string, any> = {};
    if (dto.status) params.status = dto.status;
    if (dto.date_from) params.date_from = dto.date_from;
    if (dto.date_to) params.date_to = dto.date_to;
    if (dto.limit) params.limit = dto.limit;
    if (dto.last_id) params.last_id = dto.last_id;

    const { data } = await axios.get(`${PROM_API_BASE}/messages/list`, {
      headers: this.getHeaders(token),
      params,
    });
    this.logger.debug('Prom messages raw response:', JSON.stringify(data).slice(0, 500));
    return data;
  }

  public async getMessageById(token: string, id: number) {
    this.logger.debug(`Get message by id: ${id}`);
    const { data } = await axios.get(`${PROM_API_BASE}/messages/${id}`, {
      headers: this.getHeaders(token),
    });
    return data;
  }

  public async setMessageStatus(token: string, dto: SetMessageStatusDto) {
    this.logger.debug('Set message status:', dto);
    const { data } = await axios.post(
      `${PROM_API_BASE}/messages/set_status`,
      dto,
      { headers: this.getHeaders(token) },
    );
    return data;
  }

  public async replyToMessage(token: string, dto: ReplyMessageDto) {
    this.logger.debug('Reply to message:', dto);
    const { data } = await axios.post(
      `${PROM_API_BASE}/messages/reply`,
      dto,
      { headers: this.getHeaders(token) },
    );
    return data;
  }

  // ==================== CHAT API ====================

  public async getChatRooms(token: string, dto: {
    status?: string;
    limit?: number;
    offset?: number;
    sort?: string;
  } = {}) {
    this.logger.debug('Get chat rooms:', dto);
    const params: Record<string, any> = {};
    if (dto.status) params.status = dto.status;
    if (dto.limit) params.limit = dto.limit;
    if (dto.offset) params.offset = dto.offset;
    if (dto.sort) params.sort = dto.sort;

    const { data } = await axios.get(`${PROM_API_BASE}/chat/rooms`, {
      headers: this.getHeaders(token),
      params,
    });
    this.logger.debug('Chat rooms raw response:', JSON.stringify(data).slice(0, 1000));
    return data;
  }

  public async getChatMessagesHistory(token: string, dto: GetChatMessagesHistoryDto) {
    this.logger.debug('Get chat messages history:', dto);
    const params: Record<string, any> = {};
    if (dto.room_ident) params.room_ident = dto.room_ident;
    if (dto.user_id) params.user_id = dto.user_id;
    if (dto.limit) params.limit = dto.limit;
    if (dto.offset) params.offset = dto.offset;
    if (dto.status) params.status = dto.status;
    if (dto.project) params.project = dto.project;

    const { data } = await axios.get(`${PROM_API_BASE}/chat/messages_history`, {
      headers: this.getHeaders(token),
      params,
    });
    this.logger.debug('Chat history raw response:', JSON.stringify(data).slice(0, 1000));
    return data;
  }

  public async sendChatMessage(token: string, dto: SendChatMessageDto) {
    this.logger.debug('Send chat message:', dto);
    const { data } = await axios.post(
      `${PROM_API_BASE}/chat/send_message`,
      dto,
      { headers: this.getHeaders(token) },
    );
    return data;
  }
}
