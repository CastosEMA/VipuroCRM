import { z } from 'zod';

const boolish = z
  .enum(['true', 'false', '1', '0'])
  .default('true')
  .transform((v) => v === 'true' || v === '1');

/** docker compose passes unset variables as empty strings. */
const optional = z.string().trim().optional().transform((v) => v || undefined);

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().positive().default(4000),
  WEB_ORIGIN: z.string().default('http://localhost:5173'),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 chars'),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(30),
  CREDENTIALS_ENCRYPTION_KEY: z
    .string()
    .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes, base64-encoded'),
  /** bullmq = Redis-backed queue (production). inline = in-process timers, no Redis (dev/tests). */
  QUEUE_DRIVER: z.enum(['bullmq', 'inline']).default('bullmq'),
  SYNC_WORKERS_ENABLED: boolish,
  SYNC_ORDERS_EVERY_SECONDS: z.coerce.number().int().min(30).default(120),
  SYNC_CONVERSATIONS_EVERY_SECONDS: z.coerce.number().int().min(30).default(60),
  SYNC_LISTINGS_EVERY_SECONDS: z.coerce.number().int().min(300).default(3600),
  /** Outgoing mail (password reset). Without SMTP_HOST and MAIL_FROM the feature reports itself as not set up. */
  SMTP_HOST: optional,
  SMTP_PORT: z.preprocess((v) => v || undefined, z.coerce.number().int().positive().default(465)),
  SMTP_USER: optional,
  SMTP_PASSWORD: optional,
  MAIL_FROM: optional,
  /** From @BotFather. Without it the Telegram notifications are off. One running process per token. */
  TELEGRAM_BOT_TOKEN: optional,
});

export type Env = z.infer<typeof envSchema>;

export function validateEnv(raw: Record<string, unknown>): Env {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return parsed.data;
}
