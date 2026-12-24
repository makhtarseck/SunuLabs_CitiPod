import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module.js';
import { loadEnvOrExit } from './config/env.js';
import { configureApp } from './configure-app.js';
import { RedisIoAdapter } from './realtime/redis-io.adapter.js';

const env = loadEnvOrExit();
const app = await NestFactory.create<NestExpressApplication>(AppModule.forRoot(env), {
  bufferLogs: true,
});
app.useLogger(app.get(Logger));
configureApp(app, env);
app.useWebSocketAdapter(new RedisIoAdapter(app));
await app.listen(env.PORT, '0.0.0.0');
