import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { PrismaExceptionFilter } from './common/prisma-exception.filter.js';
import type { Env } from './config/env.js';

/** Réglages HTTP communs au serveur réel et aux tests. */
export function configureApp(app: NestExpressApplication, env: Env): void {
  // Un seul proxy de confiance : Nginx.
  app.set('trust proxy', 1);
  app.use(
    helmet({
      // Swagger UI a besoin de styles en ligne ; il n'existe pas en production.
      contentSecurityPolicy: env.NODE_ENV === 'production' ? undefined : false,
      // HSTS relève de Nginx, qui termine TLS.
      strictTransportSecurity: false,
    }),
  );
  app.enableCors({
    origin: env.CORS_ORIGINS,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id'],
  });
  app.useGlobalFilters(new PrismaExceptionFilter(app.getHttpAdapter()));
  app.enableShutdownHooks();

  if (env.NODE_ENV !== 'production') {
    const config = new DocumentBuilder()
      .setTitle('CitiPod API')
      .setVersion('1')
      .addBearerAuth()
      .build();
    SwaggerModule.setup('docs', app, () => SwaggerModule.createDocument(app, config));
  }
}
