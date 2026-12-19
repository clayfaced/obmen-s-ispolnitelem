import { expect } from 'vitest';

/** Время по контракту — ISO 8601 в UTC с миллисекундами. */
export const isoTime = expect.stringMatching(
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
) as string;

/** Любой непустой текст, например сообщение об ошибке. */
export const someText = expect.stringMatching(/\S/) as string;
