import {
  Controller,
  Get,
  HttpCode,
  Post,
  Query,
  UseFilters,
  UseInterceptors,
} from '@nestjs/common';
import { PromExceptionFilter } from '@common/filters';
import { LoggingInterceptor } from '@common/interceptors';
import { PromProductsService } from './products.service';
import { Auth, CurrentUser } from '@common/decorators';
import { UserRole, UserDocument } from '@schemas/user';
import { CompanyService } from '../../company/company.service';

@Controller('/prom/products')
@UseFilters(PromExceptionFilter)
@UseInterceptors(LoggingInterceptor)
export class PromProductsController {
  constructor(
    private readonly promProductsService: PromProductsService,
    private readonly companyService: CompanyService,
  ) {}

  @Get('/list')
  @HttpCode(200)
  @Auth(UserRole.General)
  async getList(@CurrentUser() user: UserDocument) {
    let token;
    console.log('User company:', user.companyId);
    if (user.companyId) {
      const company = await this.companyService.findById(user.companyId);
      console.log('Company found:', company?.id, 'PromToken:', company?.promToken);
      token = company?.promToken;
    }
    return this.promProductsService.getList(token);
  }

  @Post('/import-sheet')
  @HttpCode(201)
  @Auth(UserRole.Admin)
  async importSheet() {
    return this.promProductsService.importSheet();
  }

  @Get('/import-status')
  @HttpCode(200)
  @Auth(UserRole.General)
  async getImportStatus(
    @Query('importId')
    importId: string,
  ) {
    return this.promProductsService.getImportStatus(importId);
  }
}
