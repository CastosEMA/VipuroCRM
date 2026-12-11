import { IsNumber, IsString, MaxLength } from 'class-validator';

export class ReplyMessageDto {
  @IsNumber()
  id: number;

  @IsString()
  @MaxLength(1000)
  message: string;
}
