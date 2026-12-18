import './config/load-env.js';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module.js';
import { configureApp } from './bootstrap.js';
import { validateEnv } from './config/env.js';

async function main() {
  const env = validateEnv(process.env);
  const app = await NestFactory.create(AppModule.forRoot(env), { bufferLogs: true });
  app.useLogger(app.get(Logger));
  configureApp(app, env);
  await app.listen(env.API_PORT);
  app.get(Logger).log(`VipuroCRM API listening on :${env.API_PORT} (queue: ${env.QUEUE_DRIVER})`);
}

void main();
