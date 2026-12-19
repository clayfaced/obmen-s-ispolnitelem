import { Logger } from '@nestjs/common';
import { createApiApp } from './api-app.js';
import { closeOnSignals, loadSettingsOrExit } from './startup.js';

// Точка входа API приложения.
const settings = loadSettingsOrExit(process.env, 'api');
const app = await createApiApp(settings);
closeOnSignals(app);
await app.listen(settings.port);
new Logger('Процесс').log({ port: settings.port, profile: settings.profile }, 'API запущен');
