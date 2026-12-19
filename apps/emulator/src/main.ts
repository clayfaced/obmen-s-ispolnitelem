import { Logger } from 'nestjs-pino';
import { createEmulatorApp } from './emulator-app.js';
import { closeOnSignals, loadSettingsOrExit } from './startup.js';

// Точка входа эмулятора исполнителя.
const settings = loadSettingsOrExit(process.env);
const app = await createEmulatorApp(settings);
closeOnSignals(app);
await app.listen(settings.port);
app.get(Logger).log({ port: settings.port }, 'Эмулятор запущен');
