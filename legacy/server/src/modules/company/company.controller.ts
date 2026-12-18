import {
  Controller,
  Get,
  Patch,
  Body,
  UseGuards,
  Request,
} from '@nestjs/common';
import { JwtAuthGuard } from '@common/guards/jwt-auth.guard';
import { RolesGuard } from '@common/guards/roles.guard';
import { Roles } from '@common/decorators/roles.decorator';
import { UserRole } from '@schemas/user';
import { CompanyService } from './company.service';
import { UpdateCompanyDto } from './dto/update-company.dto';

@Controller('company')
@UseGuards(JwtAuthGuard)
export class CompanyController {
  constructor(private readonly companyService: CompanyService) {}

  @Get()
  async getMyCompany(@Request() req) {
    return this.companyService.findById(req.user.companyId);
  }

  @Patch()
  @UseGuards(RolesGuard)
  @Roles(UserRole.Admin)
  async updateMyCompany(@Request() req, @Body() dto: UpdateCompanyDto) {
    return this.companyService.update(req.user.companyId, dto);
  }
}
