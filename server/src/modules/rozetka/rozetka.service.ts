import { Injectable, Logger, HttpException, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios, { AxiosInstance } from 'axios';

@Injectable()
export class RozetkaService {
  private readonly logger = new Logger(this.constructor.name);
  private axiosInstance: AxiosInstance;
  private token: string | null = null;
  private tokenExpiration: number | null = null;

  constructor(private configService: ConfigService) {
    this.axiosInstance = axios.create({
      baseURL: 'https://api-seller.rozetka.com.ua',
    });
  }

  /**
   * Log in to Rozetka Seller API to retrieve JWT token.
   */
  private async authenticate(): Promise<string> {
    // If token is cached and valid for the next 5 minutes, use it
    if (this.token && this.tokenExpiration && Date.now() < this.tokenExpiration - 300000) {
      return this.token;
    }

    const username = this.configService.get<string>('tokens.rozetkaUsername') || process.env.ROZETKA_USERNAME;
    const password = this.configService.get<string>('tokens.rozetkaPassword') || process.env.ROZETKA_PASSWORD;

    if (!username || !password) {
      this.logger.error('Rozetka credentials are not configured in environment variables.');
      throw new HttpException(
        'Rozetka credentials not configured',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    // Rozetka password in the API request needs to be base64 encoded
    const encodedPassword = Buffer.from(password).toString('base64');

    this.logger.debug('Authenticating to Rozetka Seller API...');

    try {
      const response = await axios.post('https://api-seller.rozetka.com.ua/sites', {
        username,
        password: encodedPassword,
      });

      if (response.data && response.data.success && response.data.content?.access_token) {
        this.token = response.data.content.access_token;
        // Token typically expires in 24 hours (86400 seconds)
        this.tokenExpiration = Date.now() + 86400 * 1000;
        this.logger.debug('Successfully authenticated to Rozetka Seller API.');
        return this.token;
      } else {
        throw new Error(response.data?.message || 'Authentication response was unsuccessful');
      }
    } catch (error) {
      this.logger.error('Failed to authenticate to Rozetka Seller API:', error.message);
      throw new HttpException(
        `Rozetka Auth Failed: ${error.message}`,
        HttpStatus.UNAUTHORIZED,
      );
    }
  }

  /**
   * Send a request to Rozetka Seller API with automatically handled authentication.
   */
  private async makeRequest<T = any>(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    url: string,
    data?: any,
    params?: any,
  ): Promise<T> {
    const token = await this.authenticate();

    try {
      const response = await this.axiosInstance.request({
        method,
        url,
        data,
        params,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
      });

      if (response.data && response.data.success) {
        return response.data.content;
      } else {
        throw new Error(response.data?.message || 'Rozetka API responded with success: false');
      }
    } catch (error) {
      this.logger.error(`Failed Rozetka API request [${method}] ${url}:`, error.message);
      if (error.response) {
        throw new HttpException(
          error.response.data?.message || `Rozetka API Error: ${error.message}`,
          error.response.status,
        );
      }
      throw new HttpException(error.message, HttpStatus.INTERNAL_SERVER_ERROR);
    }
  }

  /**
   * Search and get Rozetka orders list.
   */
  public async getOrdersList(params: {
    status?: number;
    created_from?: string; // YYYY-MM-DD
    created_to?: string; // YYYY-MM-DD
    page?: number;
    limit?: number;
  } = {}): Promise<any> {
    this.logger.debug('Fetching Rozetka orders with params:', params);
    return this.makeRequest('GET', '/orders/search', null, params);
  }

  /**
   * Get detailed Rozetka order by its ID.
   */
  public async getOrderById(orderId: number): Promise<any> {
    this.logger.debug(`Fetching Rozetka order detail by ID: ${orderId}`);
    return this.makeRequest('GET', `/orders/${orderId}`);
  }

  /**
   * Update Rozetka order status.
   */
  public async updateOrderStatus(orderId: number, statusId: number): Promise<any> {
    this.logger.debug(`Updating Rozetka order status: ${orderId} -> ${statusId}`);
    return this.makeRequest('PUT', `/orders/${orderId}`, { status: statusId });
  }

  /**
   * Send delivery declaration (tracking number) to Rozetka.
   */
  public async setTrackingNumber(orderId: number, trackingNumber: string): Promise<any> {
    this.logger.debug(`Sending tracking number to Rozetka order ${orderId}: ${trackingNumber}`);
    return this.makeRequest('PUT', `/orders/${orderId}`, { track_number: trackingNumber });
  }
}
