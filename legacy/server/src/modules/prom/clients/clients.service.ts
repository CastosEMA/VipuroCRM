import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import PromAPI, { Client as PromClient } from '@lib/prom';
import { CompanyService } from '../../company/company.service';
import { tenantStorage } from '@common/middleware/tenant.storage';

@Injectable()
export class PromClientsService {
  private readonly logger = new Logger(this.constructor.name);

  constructor(
    private configService: ConfigService,
    private companyService: CompanyService,
  ) {}

  private async getClient(): Promise<PromClient.Client> {
    const store = tenantStorage.getStore() as any;
    if (!store?.companyId) {
      // fallback to env token if outside of request context (e.g. cron job without tenant)
      return new PromAPI.Client({ token: this.configService.get('tokens.prom') });
    }
    
    const company = await this.companyService.findById(store.companyId);
    const token = company.promToken || this.configService.get('tokens.prom');
    
    return new PromAPI.Client({ token });
  }

  public async getById(clientId: number) {
    this.logger.debug('Get client by id:', {
      clientId,
    });

    try {
      const api = await this.getClient();
      const { client } = await api.getById(clientId);

      this.logger.debug('Found client:', {
        client,
      });

      return client;
    } catch (err: unknown) {
      const isNotFoundError = err['statusCode'] === 404;

      if (isNotFoundError) {
        this.logger.debug('Client not found:', {
          clientId,
        });

        return null;
      }

      throw err;
    }
  }

  public async search(query: string) {
    this.logger.debug('Search clients by query:', {
      query,
    });

    const api = await this.getClient();
    const { clients } = await api.getList({
      search_term: query,
      limit: 20,
    });

    this.logger.debug('Found clients:', {
      count: clients.length,
    });

    return clients;
  }
}
