import { IsNumber, IsOptional, IsString } from 'class-validator';

export class GetChatMessagesHistoryDto {
  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsNumber()
  limit?: number;

  @IsOptional()
  @IsNumber()
  offset?: number;

  @IsOptional()
  @IsNumber()
  user_id?: number;

  @IsOptional()
  @IsString()
  room_ident?: string;

  @IsOptional()
  @IsString()
  project?: string;
}
