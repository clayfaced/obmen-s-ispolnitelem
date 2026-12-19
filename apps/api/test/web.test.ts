import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { http } from './support/http.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiApp } from '../src/api-app.js';
import { testSettings } from './support/settings.js';

describe('API раздаёт собранный интерфейс', () => {
  let webDistDir: string;
  let app: INestApplication;

  beforeAll(async () => {
    webDistDir = await mkdtemp(join(tmpdir(), 'obmen-web-'));
    await writeFile(join(webDistDir, 'index.html'), '<!doctype html><title>Обмен</title>');
    await mkdir(join(webDistDir, 'assets'));
    await writeFile(join(webDistDir, 'assets', 'app.js'), 'console.log("app");');

    app = await createApiApp(
      testSettings({
        // Раздаче интерфейса БД не нужна.
        DATABASE_URL: 'postgres://obmen:obmen@127.0.0.1:1/obmen',
        WEB_DIST_DIR: webDistDir,
      }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    await rm(webDistDir, { recursive: true, force: true });
  });

  it('по корневому адресу отдаёт страницу интерфейса', async () => {
    const response = await http(app).get('/');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/text\/html/);
    expect(response.text).toContain('<title>Обмен</title>');
  });

  it('по адресу страницы интерфейса отдаёт ту же страницу: маршрут разбирает интерфейс', async () => {
    const response = await http(app).get('/tasks/1024');

    expect(response.status).toBe(200);
    expect(response.text).toContain('<title>Обмен</title>');
  });

  it('отдаёт файлы сборки, а несуществующий файл — 404', async () => {
    const asset = await http(app).get('/assets/app.js');
    const missing = await http(app).get('/assets/missing.js');

    expect(asset.status).toBe(200);
    expect(asset.text).toContain('console.log');
    expect(missing.status).toBe(404);
  });

  it('неизвестный адрес API отвечает 404 в JSON, а не страницей интерфейса', async () => {
    const response = await http(app).get('/api/unknown');

    expect(response.status).toBe(404);
    expect(response.headers['content-type']).toMatch(/application\/json/);
  });
});
