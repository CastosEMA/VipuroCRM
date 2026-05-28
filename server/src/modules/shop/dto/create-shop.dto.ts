import { IsString, IsEnum, IsOptional, IsBoolean } from 'class-validator';
import { MarketplaceType } from '@schemas/shop/marketplace-type.enum';

export class CreateShopDto {
  @IsString()
  name: string;

  @IsEnum(MarketplaceType)
  marketplace: MarketplaceType;

  @IsOptional()
  @IsString()
  token?: string;

  @IsOptional()
  @IsString()
  username?: string;

  @IsOptional()
  @IsString()
  password?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
