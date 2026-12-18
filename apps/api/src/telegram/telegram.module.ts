import { Body, Controller, Delete, Get, HttpCode, Module, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types.js';
import { Auth, NoImpersonation } from '../auth/decorators.js';
import { ZodPipe } from '../common/zod.js';
import { TelegramApi } from './telegram.api.js';
import { TelegramLinksService } from './telegram-links.service.js';
import { TelegramNotifier } from './telegram-notifier.js';
import { TelegramPoller } from './telegram-poller.js';

const prefsBody = z.object({ orders: z.boolean(), chats: z.boolean(), parcels: z.boolean() }).partial();
const shopPrefBody = z.object({ shopId: z.uuid(), kind: z.enum(['orders', 'chats', 'parcels']), on: z.boolean() });

/** Everyone connects only their own Telegram; support signed in as a client must not attach theirs. */
@Controller('telegram')
export class TelegramController {
  constructor(private readonly links: TelegramLinksService) {}

  @Get()
  status(@Auth() auth: AuthContext) {
    return this.links.status(auth);
  }

  @Post('link')
  @NoImpersonation()
  link(@Auth() auth: AuthContext) {
    return this.links.createCode(auth);
  }

  @Patch()
  @NoImpersonation()
  prefs(@Auth() auth: AuthContext, @Body(new ZodPipe(prefsBody)) body: z.infer<typeof prefsBody>) {
    return this.links.setPrefs(auth, body);
  }

  @Patch('shop')
  @NoImpersonation()
  shopPref(@Auth() auth: AuthContext, @Body(new ZodPipe(shopPrefBody)) body: z.infer<typeof shopPrefBody>) {
    return this.links.setShopPref(auth, body);
  }

  @Delete()
  @HttpCode(204)
  @NoImpersonation()
  async disconnect(@Auth() auth: AuthContext) {
    await this.links.disconnect(auth);
  }
}

@Module({ controllers: [TelegramController], providers: [TelegramApi, TelegramLinksService, TelegramNotifier, TelegramPoller] })
export class TelegramModule {}
