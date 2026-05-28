import { IsOptional, IsString, MaxLength } from 'class-validator';

export class SendChatMessageDto {
  @IsOptional()
  @IsString()
  user_id?: string;

  @IsOptional()
  @IsString()
  room_ident?: string;

  @IsString()
  @MaxLength(2000)
  body: string;

  @IsOptional()
  @IsString()
  project?: string;

  @IsOptional()
  @IsString()
  shopId?: string;
}
