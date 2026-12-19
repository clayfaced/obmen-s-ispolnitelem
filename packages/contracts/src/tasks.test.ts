import { describe, expect, it } from 'vitest';
import { amountRublesSchema, purposeSchema } from './index.js';

describe('Сумма в рублях из формы', () => {
  it.each([
    ['100', 10_000],
    ['1 234,56', 123_456],
    ['1\u00a0234,5', 123_450],
    ['0,29', 29],
    ['0.01', 1],
    ['  42 ', 4_200],
  ])('«%s» — %i копеек', (text, kopecks) => {
    expect(amountRublesSchema.parse(text)).toBe(kopecks);
  });

  it.each([
    ['', 'Введите сумму'],
    ['   ', 'Введите сумму'],
    ['12,345', 'Введите сумму числом, не больше двух знаков после запятой'],
    ['-5', 'Введите сумму числом, не больше двух знаков после запятой'],
    ['1e3', 'Введите сумму числом, не больше двух знаков после запятой'],
    ['0', 'Сумма должна быть больше нуля'],
    ['0,00', 'Сумма должна быть больше нуля'],
    ['900719925474100', 'Сумма слишком большая'],
  ])('«%s» не проходит: %s', (text, message) => {
    const result = amountRublesSchema.safeParse(text);

    expect(result.error?.issues.map((issue) => issue.message)).toEqual([message]);
  });
});

describe('Назначение', () => {
  it('обрезает пробелы и считает длину после обрезки', () => {
    expect(purposeSchema.parse(`  ${'я'.repeat(210)}  `)).toHaveLength(210);
    expect(purposeSchema.safeParse('я'.repeat(211)).success).toBe(false);
    expect(purposeSchema.safeParse('   ').error?.issues[0]?.message).toBe('Введите назначение');
  });
});
