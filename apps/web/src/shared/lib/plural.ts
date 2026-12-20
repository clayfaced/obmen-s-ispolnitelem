const rules = new Intl.PluralRules('ru');

/** Формы слова для числа: «1 расхождение», «2 расхождения», «5 расхождений»; дробных нет. */
export type PluralForms = readonly [one: string, few: string, many: string];

/** Слово в форме для числа по правилам русского языка (`Intl.PluralRules('ru')`, F38). */
export function pluralForm(count: number, [one, few, many]: PluralForms): string {
  switch (rules.select(count)) {
    case 'one':
      return one;
    case 'few':
      return few;
    default:
      return many;
  }
}
