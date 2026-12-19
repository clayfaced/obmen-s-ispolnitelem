/**
 * Ядро правил (ADR-0023): модель состояний задания на чистом TypeScript, без NestJS, БД и сети.
 * Модуль читает строку задания под блокировкой, передаёт её ядру вместе с событием и текущим
 * временем, получает решение и записывает его.
 */
export * from './model.js';
export { statusOf, techStateOf } from './status.js';
export { createTask } from './task.js';
export type { Decision, InitiatorEvent, NewQueueRecord, RuleContext } from './decision.js';
export { applyInfo, judgeInfo, type InfoDecision, type InfoEvent } from './info.js';
