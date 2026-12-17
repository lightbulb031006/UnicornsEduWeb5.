import 'dotenv/config';
import { setDefaultResultOrder } from 'node:dns';

// Prefer IPv4 when resolving Supabase pooler hostnames (VPS without IPv6 route).
setDefaultResultOrder('ipv4first');

// Cột `@db.Time` (giờ học, giờ buổi bù) được parse bằng `new Date('1970-01-01THH:mm')`
// (giờ local) nhưng có chỗ đọc lại bằng `toISOString()` (UTC). Prod chạy UTC nên
// khớp; máy dev ở +07 thì lệch 7 tiếng (vd. buổi bù 19:00 lưu thành 12:00 → tạo
// buổi học báo lệch quá 3 tiếng). Ép UTC khi môi trường không chỉ định TZ.
if (!process.env.TZ) {
  process.env.TZ = 'UTC';
}

import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import cookieParser from 'cookie-parser';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { loadLmsProfile } from './lms-profile/lms-profile';

function parseTrustProxy(
  value: string | undefined,
): boolean | number | string | undefined {
  const normalizedValue = value?.trim();

  if (!normalizedValue) {
    return undefined;
  }

  if (normalizedValue === 'true') {
    return true;
  }

  if (normalizedValue === 'false') {
    return false;
  }

  const parsedValue = Number.parseInt(normalizedValue, 10);
  if (!Number.isNaN(parsedValue)) {
    return parsedValue;
  }

  return normalizedValue;
}

function normalizeCorsOrigin(value: string | undefined): string | undefined {
  const normalizedValue = value?.trim().replace(/\/+$/, '');
  return normalizedValue || undefined;
}

async function bootstrap() {
  // Fail-fast: thiếu / sai LMS_PROFILE thì không khởi động (ADR 2026-10-07-instance-subject-profile).
  loadLmsProfile(process.env);

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    cors: {
      origin: normalizeCorsOrigin(process.env.FRONTEND_URL),
      credentials: true,
    },
    rawBody: true,
  });
  const trustProxy = parseTrustProxy(process.env.TRUST_PROXY);

  if (trustProxy !== undefined) {
    app.set('trust proxy', trustProxy);
  }

  app.use(cookieParser());

  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
    }),
  );

  const config = new DocumentBuilder()
    .setTitle('UniEdu API')
    .setDescription('API backend cho UniEdu 5.0')
    .setVersion('1.0')
    .addCookieAuth('access_token', {
      description: 'Access token for authentication',
      type: 'http',
      scheme: 'bearer',
      bearerFormat: 'JWT',
      in: 'cookie',
    })
    .addCookieAuth('refresh_token', {
      description: 'Refresh token for authentication',
      type: 'http',
      scheme: 'bearer',
      bearerFormat: 'JWT',
      in: 'cookie',
    })
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api', app, document);

  await app.listen(process.env.PORT ?? 4000);
}
void bootstrap();
