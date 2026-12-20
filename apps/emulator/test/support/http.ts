import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

/** HTTP-запросы к приложению NestJS без запуска сервера на порту. */
export function http(app: INestApplication) {
  return request(app.getHttpServer() as Server);
}
