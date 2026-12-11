import { IsArray, IsEnum, IsNumber } from 'class-validator';
import { MessageStatus } from './get-messages-list.dto';

export class SetMessageStatusDto {
  @IsEnum(MessageStatus)
  status: MessageStatus;

  @IsArray()
  @IsNumber({}, { each: true })
  ids: number[];
}
