import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Shop, ShopDocument, ShopModel } from '@schemas/shop/shop.schema';
import { Types } from 'mongoose';
import { CreateShopDto } from './dto/create-shop.dto';
import { UpdateShopDto } from './dto/update-shop.dto';

@Injectable()
export class ShopService {
  constructor(
    @InjectModel(Shop.name)
    private readonly shopModel: ShopModel,
  ) {}

  async findAllByCompany(companyId: Types.ObjectId): Promise<ShopDocument[]> {
    return this.shopModel
      .find({ companyId })
      .select('-credentials.password -credentials.token -credentials.clientSecret')
      .sort({ createdAt: -1 })
      .exec();
  }

  async findActivePromShopsWithTokens(companyId: Types.ObjectId): Promise<ShopDocument[]> {
    return this.shopModel
      .find({ companyId, marketplace: 'PROM', isActive: true })
      .exec();
  }

  async findByIdAndCompany(
    shopId: string,
    companyId: Types.ObjectId,
  ): Promise<ShopDocument> {
    const shop = await this.shopModel
      .findOne({ _id: shopId, companyId })
      .exec();
    if (!shop) throw new NotFoundException(`Shop not found`);
    return shop;
  }

  async create(
    companyId: Types.ObjectId,
    dto: CreateShopDto,
  ): Promise<ShopDocument> {
    const shop = new this.shopModel({
      companyId,
      name: dto.name,
      marketplace: dto.marketplace,
      isActive: dto.isActive ?? true,
      credentials: {
        token: dto.token,
        username: dto.username,
        password: dto.password,
      },
    });
    return shop.save();
  }

  async update(
    shopId: string,
    companyId: Types.ObjectId,
    dto: UpdateShopDto,
  ): Promise<ShopDocument> {
    const shop = await this.findByIdAndCompany(shopId, companyId);

    if (dto.name !== undefined) shop.name = dto.name;
    if (dto.isActive !== undefined) shop.isActive = dto.isActive;

    if (dto.token !== undefined) shop.credentials = { ...shop.credentials, token: dto.token };
    if (dto.username !== undefined) shop.credentials = { ...shop.credentials, username: dto.username };
    if (dto.password !== undefined) shop.credentials = { ...shop.credentials, password: dto.password };

    return shop.save();
  }

  async delete(shopId: string, companyId: Types.ObjectId): Promise<void> {
    const result = await this.shopModel.deleteOne({ _id: shopId, companyId }).exec();
    if (result.deletedCount === 0) throw new NotFoundException(`Shop not found`);
  }
}
