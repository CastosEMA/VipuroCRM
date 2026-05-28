import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  UseGuards,
  Request,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { JwtAuthGuard } from '@common/guards/jwt-auth.guard';
import { RolesGuard } from '@common/guards/roles.guard';
import { Roles } from '@common/decorators/roles.decorator';
import { UserRole } from '@schemas/user';
import { ShopService } from './shop.service';
import { CreateShopDto } from './dto/create-shop.dto';
import { UpdateShopDto } from './dto/update-shop.dto';

@Controller('shops')
@UseGuards(JwtAuthGuard)
export class ShopController {
  constructor(private readonly shopService: ShopService) {}

  /** GET /shops — список всіх магазинів компанії */
  @Get()
  async getAll(@Request() req) {
    return this.shopService.findAllByCompany(req.user.companyId);
  }

  /** GET /shops/:id */
  @Get(':id')
  async getOne(@Request() req, @Param('id') id: string) {
    return this.shopService.findByIdAndCompany(id, req.user.companyId);
  }

  /** POST /shops — створити новий магазин (тільки Admin) */
  @Post()
  @UseGuards(RolesGuard)
  @Roles(UserRole.Admin)
  async create(@Request() req, @Body() dto: CreateShopDto) {
    return this.shopService.create(req.user.companyId, dto);
  }

  /** PATCH /shops/:id — оновити магазин (тільки Admin) */
  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.Admin)
  async update(@Request() req, @Param('id') id: string, @Body() dto: UpdateShopDto) {
    return this.shopService.update(id, req.user.companyId, dto);
  }

  /** DELETE /shops/:id — видалити магазин (тільки Admin) */
  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.Admin)
  @HttpCode(HttpStatus.NO_CONTENT)
  async delete(@Request() req, @Param('id') id: string) {
    return this.shopService.delete(id, req.user.companyId);
  }
}
