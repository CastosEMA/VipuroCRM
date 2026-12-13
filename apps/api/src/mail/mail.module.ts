import { Global, Inject, Injectable, Module } from '@nestjs/common';
import { createTransport } from 'nodemailer';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';

@Injectable()
export class MailService {
  constructor(@Inject(ENV) private readonly env: Env) {}

  get configured() {
    return Boolean(this.env.SMTP_HOST && this.env.MAIL_FROM);
  }

  async send(mail: { to: string; subject: string; text: string }) {
    const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, MAIL_FROM } = this.env;
    const transport = createTransport({
      host: SMTP_HOST,
      port: SMTP_PORT,
      secure: SMTP_PORT === 465,
      requireTLS: SMTP_PORT !== 465,
      auth: SMTP_USER ? { user: SMTP_USER, pass: SMTP_PASSWORD } : undefined,
      connectionTimeout: 15_000,
      socketTimeout: 30_000,
    });
    await transport.sendMail({ from: MAIL_FROM, ...mail });
  }
}

@Global()
@Module({ providers: [MailService], exports: [MailService] })
export class MailModule {}
