import { z } from 'zod';
import { ru } from 'zod/locales';

// Сообщения об ошибках проверки — на русском, из встроенной локали zod (ADR-0025).
// Настройка выполняется при первом импорте пакета и действует в API и в интерфейсе.
z.config(ru());

export * from './api-error.js';
export * from './audit.js';
export * from './auth.js';
export * from './completion-report.js';
export * from './health.js';
export * from './initiator-tasks.js';
export * from './lists.js';
export * from './operator-queue.js';
export * from './operator-tasks.js';
export * from './queue-records.js';
export * from './reconciliations.js';
export * from './recipients.js';
export * from './tasks.js';
export * from './unparsed-messages.js';
