import { existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { Logger } from 'nestjs-pino';

/**
 * API раздаёт собранный интерфейс, поэтому у приложения один адрес.
 * Файлы сборки отдаются как есть, любой другой адрес страницы — `index.html`:
 * маршруты интерфейса разбирает React Router. `/api/*` и `/health/*` остаются за API.
 */
export function serveWeb(app: NestExpressApplication, webDistDir: string): void {
  const indexHtml = join(webDistDir, 'index.html');
  if (!existsSync(indexHtml)) {
    app.get(Logger).warn({ webDistDir }, 'Собранный интерфейс не найден, страницы не раздаются');
    return;
  }

  app.useStaticAssets(webDistDir, { index: false });
  app.use((req: Request, res: Response, next: NextFunction) => {
    const isPage =
      (req.method === 'GET' || req.method === 'HEAD') &&
      !isServerPath(req.path) &&
      extname(req.path) === '';
    if (!isPage) {
      next();
      return;
    }
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(indexHtml);
  });
}

function isServerPath(path: string): boolean {
  return path === '/api' || path.startsWith('/api/') || path.startsWith('/health/');
}
