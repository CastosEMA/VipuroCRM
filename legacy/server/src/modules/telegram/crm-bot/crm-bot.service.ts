import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { User, UserDocument, UserModel } from '@schemas/user';
import { TTelegramUser } from '../common/types';
import { TelegrafException } from 'nestjs-telegraf';
import { MarkdownHelper } from '../common/helpers';
import { AuthService } from '../../auth/auth.service';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class CrmBotService {
  constructor(
    @InjectModel(User.name) private userModel: UserModel,
    private readonly authService: AuthService,
    private readonly configService: ConfigService,
  ) {}

  private async getUserByTelegramId(
    telegramId: TTelegramUser['telegramId'],
  ): Promise<UserDocument> {
    const user = await this.userModel.getByTelegram(telegramId);
    if (!user) {
      throw new TelegrafException('User not found!');
    }
    return user;
  }

  public async getAuthToken(telegramId: TTelegramUser['telegramId']) {
    const user = await this.getUserByTelegramId(telegramId);
    const token = this.authService.generateAuthToken(user);

    const tokenMsg = MarkdownHelper.bold('Token');
    const tokenText = MarkdownHelper.monospaced(token.accessToken);

    return `${tokenMsg}:\n${tokenText}`;
  }

  public getClientUrl() {
    const port = this.configService.get('client.localPort');
    const url = `http://localhost:${port}`;

    const urlMsg = MarkdownHelper.bold('CRM URL');
    const urlText = MarkdownHelper.monospaced(url);

    return `${urlMsg}: ${urlText}`;
  }

  public async getLoginUrl(telegramId: TTelegramUser['telegramId']) {
    const user = await this.getUserByTelegramId(telegramId);
    const token = this.authService.generateAuthToken(user);
    const port = this.configService.get('client.localPort');
    const url = `http://localhost:${port}?token=${token.accessToken}`;

    const urlMsg = MarkdownHelper.bold('Login URL');
    const urlText = MarkdownHelper.monospaced(url);

    return `${urlMsg}: ${urlText}`;
  }
}
