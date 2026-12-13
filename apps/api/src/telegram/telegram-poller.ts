import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { setTimeout as sleep } from 'node:timers/promises';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { TelegramApi } from './telegram.api.js';
import { TelegramLinksService } from './telegram-links.service.js';

interface Update {
  update_id: number;
  message?: { text?: string; chat: { id: number; type: string } };
}

/** Reads what people write to the bot. One process per bot token: Telegram refuses a second reader. */
@Injectable()
export class TelegramPoller implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(TelegramPoller.name);
  private readonly stop = new AbortController();

  constructor(
    private readonly api: TelegramApi,
    private readonly links: TelegramLinksService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap() {
    if (this.api.configured && this.env.SYNC_WORKERS_ENABLED) void this.loop();
  }

  onModuleDestroy() {
    this.stop.abort();
  }

  private async loop() {
    let offset = 0;
    let failures = 0;
    while (!this.stop.signal.aborted) {
      try {
        const updates = await this.api.call<Update[]>('getUpdates', { offset, timeout: 50, allowed_updates: ['message'] }, { timeoutMs: 65_000, signal: this.stop.signal });
        failures = 0;
        for (const u of updates) {
          offset = u.update_id + 1;
          await this.handle(u).catch((err: Error) => this.logger.warn(`Telegram message not handled: ${err.message}`));
        }
      } catch (err) {
        if (this.stop.signal.aborted) return;
        failures++;
        // A long poll drops now and then, and a restart overlaps with the old process: only a lasting problem is news.
        if (failures % 10 === 5) this.logger.warn(`Telegram is not reachable: ${(err as Error).message}`);
        await sleep(Math.min(failures * 2_000, 60_000), undefined, { signal: this.stop.signal }).catch(() => {});
      }
    }
  }

  async handle(u: Update) {
    // In a group everyone would see the orders.
    if (!u.message || u.message.chat.type !== 'private') return;
    const chatId = String(u.message.chat.id);
    const text = await this.links.handleText(chatId, u.message.text ?? '');
    await this.api.call('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML' });
  }
}
