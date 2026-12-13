import { Inject, Injectable } from '@nestjs/common';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';

export class TelegramError extends Error {
  constructor(
    /** 0 = no answer at all. */
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
  /** The person blocked the bot or deleted the account. */
  get gone() {
    return this.status === 403;
  }
  get retryable() {
    return this.status === 0 || this.status === 401 || this.status === 409 || this.status === 429 || this.status >= 500;
  }
}

/** Thin Bot API client. The token is part of the URL, so errors never carry the original request. */
@Injectable()
export class TelegramApi {
  private username?: string;

  constructor(@Inject(ENV) private readonly env: Env) {}

  get configured() {
    return Boolean(this.env.TELEGRAM_BOT_TOKEN);
  }

  async call<T = unknown>(method: string, body: object = {}, opts: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<T> {
    const timeout = AbortSignal.timeout(opts.timeoutMs ?? 20_000);
    let res: Response;
    let data: { ok: boolean; result: T; description?: string };
    try {
      res = await fetch(`https://api.telegram.org/bot${this.env.TELEGRAM_BOT_TOKEN}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: opts.signal ? AbortSignal.any([timeout, opts.signal]) : timeout,
      });
      data = (await res.json()) as typeof data;
    } catch (err) {
      throw new TelegramError(0, `Telegram ${method}: no answer (${(err as Error).name})`);
    }
    if (!data.ok) throw new TelegramError(res.status, `Telegram ${method}: ${res.status} ${data.description ?? ''}`);
    return data.result;
  }

  async botUsername() {
    return (this.username ??= (await this.call<{ username: string }>('getMe')).username);
  }
}
