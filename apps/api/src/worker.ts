import { closeOnSignals, loadSettingsOrExit } from './startup.js';
import { createWorkerApp } from './worker-app.js';

// Точка входа фонового процесса. В Docker Compose их два.
const settings = loadSettingsOrExit(process.env, 'worker');
const app = await createWorkerApp(settings);
closeOnSignals(app);
await app.init();
