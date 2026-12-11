import { IsNotEmpty, IsNumber, IsString, IsOptional } from 'class-validator';

export class SetProductSaleOrderDto {
  @IsString()
  @IsNotEmpty()
  productSaleId: string;

  @IsNumber()
  @IsOptional()
  promOrderId?: number;

  @IsNumber()
  @IsOptional()
  rozetkaOrderId?: number;

  @IsString()
  @IsOptional()
  platform?: string;
}
