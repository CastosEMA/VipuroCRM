/*external modules*/
import { Injectable, Logger, UnauthorizedException, ConflictException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import * as bcrypt from 'bcryptjs';
/*services*/
import { JwtService } from '@nestjs/jwt';
import { CompanyService } from '../company/company.service';
/*schemas*/
import { User, UserDocument, UserRole } from '@schemas/user';
import { Company, CompanyDocument, CompanyModel } from '@schemas/company';
/*dto*/
import { RegisterCompanyDto } from './dto/register-company.dto';
import { LoginDto } from './dto/login.dto';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private jwtService: JwtService,
    private companyService: CompanyService,
    @InjectModel(User.name) private userModel: Model<UserDocument>,
  ) {}

  public generateAuthToken(user: UserDocument) {
    const payload = {
      sub: user.id,
      companyId: user.companyId.toString(),
      role: user.role,
    };
    return {
      accessToken: this.jwtService.sign(payload),
    };
  }

  async register(dto: RegisterCompanyDto) {
    this.logger.log(`Registering new company: ${dto.companyName}`);

    // Перевіряємо чи немає такого email
    const existingUser = await this.userModel
      .findOne({ email: dto.email })
      .exec();
    if (existingUser) {
      throw new ConflictException('User with this email already exists');
    }

    // Створюємо компанію
    const company = await this.companyService.create({
      name: dto.companyName,
    });

    // Хешуємо пароль
    const passwordHash = await bcrypt.hash(dto.password, 12);

    // Створюємо першого адміна
    const user = await this.userModel.create({
      companyId: company._id,
      name: dto.ownerName,
      email: dto.email,
      passwordHash,
      role: UserRole.Admin,
      hasBotAccess: false,
      telegramId: dto.telegramId ?? undefined,
      username: dto.username ?? undefined,
      isActive: true,
    });

    this.logger.log(`Company ${company.name} registered with admin user ${user.email}`);

    return {
      company: {
        id: company._id,
        name: company.name,
        subscriptionStatus: company.subscriptionStatus,
        subscriptionEndDate: company.subscriptionEndDate,
      },
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
      ...this.generateAuthToken(user),
    };
  }

  async loginWithEmail(dto: LoginDto) {
    // Знаходимо юзера з паролем
    const user = await this.userModel
      .findOne({ email: dto.email })
      .select('+passwordHash')
      .exec();

    if (!user || !user.passwordHash) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const isPasswordValid = await bcrypt.compare(dto.password, user.passwordHash);
    if (!isPasswordValid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    if (!user.isActive) {
      throw new UnauthorizedException('Your account has been deactivated');
    }

    // Перевіряємо підписку компанії
    const company = await this.companyService.findById(user.companyId);
    this.companyService.checkSubscription(company);

    return {
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        companyId: user.companyId,
      },
      company: {
        id: company._id,
        name: company.name,
        subscriptionStatus: company.subscriptionStatus,
        subscriptionEndDate: company.subscriptionEndDate,
      },
      ...this.generateAuthToken(user),
    };
  }

  async loginWithTelegram(telegramId: number) {
    const user = await this.userModel.findOne({ telegramId }).exec();
    if (!user) {
      throw new UnauthorizedException('User not found. Please register first.');
    }
    if (!user.isActive) {
      throw new UnauthorizedException('Your account has been deactivated');
    }

    const company = await this.companyService.findById(user.companyId);
    this.companyService.checkSubscription(company);

    return {
      user: {
        id: user._id,
        name: user.name,
        role: user.role,
        companyId: user.companyId,
      },
      ...this.generateAuthToken(user),
    };
  }
}
