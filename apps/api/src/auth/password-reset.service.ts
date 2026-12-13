import { BadRequestException, Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { CryptoService } from '../crypto/crypto.service.js';
import { PrismaService } from '../database/prisma.service.js';
import { MailService } from '../mail/mail.module.js';
import { AuthService } from './auth.service.js';

const TTL_MS = 60 * 60_000;
/** One letter per account per minute, whatever IP asks. */
const COOLDOWN_MS = 60_000;

@Injectable()
export class PasswordResetService {
  private readonly log = new Logger(PasswordResetService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Answers the same for known and unknown emails; the letter goes out after the response, so timing is no hint either. */
  request(email: string) {
    if (!this.mail.configured) throw new ServiceUnavailableException('Відновлення пароля листом ще не налаштоване. Напишіть тому, хто дав вам доступ до CRM.');
    void this.sendLink(email).catch((err: Error) => this.log.error(`Password reset letter failed: ${err.message}`));
  }

  async reset(token: string, newPassword: string) {
    const invalid = () => new BadRequestException('Посилання вже недійсне. Запросіть новий лист.');
    const row = await this.prisma.passwordReset.findUnique({ where: { tokenHash: CryptoService.sha256(token) }, include: { user: { select: { isActive: true } } } });
    if (!row || row.usedAt || row.expiresAt < new Date() || !row.user.isActive) throw invalid();
    const passwordHash = await AuthService.hashPassword(newPassword);
    await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      // Conditional: of two simultaneous uses only one wins.
      const used = await tx.passwordReset.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: now } });
      if (!used.count) throw invalid();
      await tx.passwordReset.updateMany({ where: { userId: row.userId, usedAt: null }, data: { usedAt: now } });
      await tx.user.update({ where: { id: row.userId }, data: { passwordHash } });
      await tx.session.updateMany({ where: { userId: row.userId, revokedAt: null }, data: { revokedAt: now } });
    });
  }

  private async sendLink(email: string) {
    const user = await this.prisma.user.findUnique({ where: { email }, select: { id: true, isActive: true } });
    if (!user?.isActive) return;
    const recent = await this.prisma.passwordReset.count({ where: { userId: user.id, createdAt: { gt: new Date(Date.now() - COOLDOWN_MS) } } });
    if (recent) return;
    const { token, hash } = CryptoService.randomToken();
    const row = await this.prisma.passwordReset.create({ data: { userId: user.id, tokenHash: hash, expiresAt: new Date(Date.now() + TTL_MS) } });
    // After "#", so the token never reaches server logs or the Referer header.
    const link = `${this.env.WEB_ORIGIN.split(',')[0]!.trim()}/reset-password#${token}`;
    try {
      await this.mail.send({
        to: email,
        subject: 'Відновлення пароля у Vipuro CRM',
        text: `Вітаємо!\n\nЩоб задати новий пароль у Vipuro CRM, відкрийте посилання:\n${link}\n\nВоно діє одну годину і спрацює один раз.\nЯкщо ви цього не просили, просто не зважайте на лист: пароль залишиться старим.\n`,
      });
    } catch (err) {
      await this.prisma.passwordReset.delete({ where: { id: row.id } }); // let the user ask again right away
      throw err;
    }
  }
}
