import { IsString, IsOptional, MinLength, MaxLength } from 'class-validator';

export class UpdateCompanyDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @IsString()
  telegramBotToken?: string;

  @IsOptional()
  @IsString()
  telegramBotName?: string;

  @IsOptional()
  @IsString()
  novaPoshtaToken?: string;

  @IsOptional()
  @IsString()
  promToken?: string;

  @IsOptional()
  @IsString()
  rozetkaUsername?: string;

  @IsOptional()
  @IsString()
  rozetkaPassword?: string;
}
