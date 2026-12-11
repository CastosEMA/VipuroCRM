import { IsEmail, IsString, MinLength, MaxLength, IsOptional, IsNumber } from 'class-validator';

export class RegisterCompanyDto {
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  companyName: string;

  @IsString()
  @MinLength(2)
  @MaxLength(50)
  ownerName: string;

  @IsEmail()
  email: string;

  @IsString()
  @MinLength(6)
  password: string;

  @IsOptional()
  @IsNumber()
  telegramId?: number;

  @IsOptional()
  @IsString()
  username?: string;
}
