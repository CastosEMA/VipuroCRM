import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Company, CompanyDocument, CompanyModel, CompanySubscriptionStatus } from '@schemas/company';
import { Types } from 'mongoose';

@Injectable()
export class CompanyService {
  private readonly logger = new Logger(CompanyService.name);

  constructor(
    @InjectModel(Company.name) private companyModel: CompanyModel,
  ) {}

  async create(data: {
    name: string;
    telegramBotToken?: string;
    telegramBotName?: string;
    novaPoshtaToken?: string;
    promToken?: string;
  }): Promise<CompanyDocument> {
    this.logger.log(`Creating company: ${data.name}`);

    const company = new this.companyModel({
      ...data,
      subscriptionStatus: CompanySubscriptionStatus.Trial,
      subscriptionEndDate: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
      maxUsers: 5,
    });

    return company.save();
  }

  async findById(id: string | Types.ObjectId): Promise<CompanyDocument> {
    const company = await this.companyModel.findById(id).exec();
    if (!company) throw new NotFoundException('Company not found');
    return company;
  }

  async update(
    id: string | Types.ObjectId,
    data: Partial<Pick<Company,
      'name' | 'telegramBotToken' | 'telegramBotName' |
      'novaPoshtaToken' | 'promToken' | 'rozetkaUsername' | 'rozetkaPassword'
    >>,
  ): Promise<CompanyDocument> {
    const company = await this.companyModel
      .findByIdAndUpdate(id, { $set: data }, { new: true })
      .exec();
    if (!company) throw new NotFoundException('Company not found');
    return company;
  }

  checkSubscription(company: CompanyDocument): void {
    if (company.subscriptionStatus === CompanySubscriptionStatus.Suspended) {
      throw new ForbiddenException('Your account has been suspended. Please contact support.');
    }
    if (
      company.subscriptionStatus === CompanySubscriptionStatus.Expired ||
      (company.subscriptionEndDate && company.subscriptionEndDate < new Date())
    ) {
      throw new ForbiddenException('Your subscription has expired. Please renew to continue.');
    }
  }

  async extendSubscription(
    id: string | Types.ObjectId,
    days: number,
  ): Promise<CompanyDocument> {
    const company = await this.findById(id);
    const baseDate =
      company.subscriptionEndDate > new Date()
        ? company.subscriptionEndDate
        : new Date();

    const newEndDate = new Date(baseDate.getTime() + days * 24 * 60 * 60 * 1000);

    return this.companyModel.findByIdAndUpdate(
      id,
      {
        $set: {
          subscriptionEndDate: newEndDate,
          subscriptionStatus: CompanySubscriptionStatus.Active,
        },
      },
      { new: true },
    ).exec();
  }
}
