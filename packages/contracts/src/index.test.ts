import { describe, expect, it } from 'vitest';
import { healthResponseSchema } from './index.js';

describe('Пакет контрактов', () => {
  it('сообщает об ошибках проверки по-русски', () => {
    const result = healthResponseSchema.safeParse({ status: 'broken' });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toMatch(/^Неверный/);
  });
});
