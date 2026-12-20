import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Пары «текст — фон» и «рамка — фон» темы (WCAG 2.2 AA): текст не ниже 4,5:1,
 * рамки полей и значки исхода — не ниже 3:1. Значения берутся из `:root` файла темы.
 */
const css = readFileSync(new URL('./index.css', import.meta.url), 'utf8');

type Rgb = readonly [number, number, number];

/** Цвета `:root` вида `--имя: oklch(L C H)` в sRGB 0…1 (гамма). */
function rootColors(source: string): Map<string, Rgb> {
  const root = /:root\s*\{([^}]*)\}/.exec(source)?.[1] ?? '';
  const colors = new Map<string, Rgb>();
  for (const [, name, l, c, h] of root.matchAll(
    /--([\w-]+):\s*oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\)/g,
  )) {
    colors.set(name ?? '', oklchToSrgb(Number(l), Number(c), Number(h)));
  }
  return colors;
}

function oklchToSrgb(l: number, c: number, hue: number): Rgb {
  const a = c * Math.cos((hue * Math.PI) / 180);
  const b = c * Math.sin((hue * Math.PI) / 180);
  const l1 = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m1 = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s1 = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l1 - 3.3077115913 * m1 + 0.2309699292 * s1,
    -1.2684380046 * l1 + 2.6097574011 * m1 - 0.3413193965 * s1,
    -0.0041960863 * l1 - 0.7034186147 * m1 + 1.707614701 * s1,
  ];
  const [r = 0, g = 0, bl = 0] = linear.map((v) => {
    const x = Math.min(1, Math.max(0, v));
    return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
  });
  return [r, g, bl];
}

function luminance([r, g, b]: Rgb): number {
  const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Полупрозрачный цвет поверх фона — так его смешивает браузер (в гамме sRGB). */
function over(top: Rgb, alpha: number, base: Rgb): Rgb {
  return [0, 1, 2].map((i) => top[i]! * alpha + base[i]! * (1 - alpha)) as unknown as Rgb;
}

const colors = rootColors(css);
const color = (name: string): Rgb => {
  const value = colors.get(name);
  if (value === undefined) throw new Error(`В :root нет цвета --${name}`);
  return value;
};
const white: Rgb = [1, 1, 1];

describe('Контраст темы', () => {
  it('нейтральных значений shadcn и тёмной темы нет', () => {
    expect(css).not.toMatch(/oklch\(0\.922 0 0\)/);
    expect(css).not.toMatch(/\.dark\b|@custom-variant dark/);
    expect(css).not.toMatch(/Geist/);
    expect(color('background')).not.toEqual(white);
  });

  it.each([
    ['чернила на листе', 'foreground', 'card'],
    ['чернила на поле', 'foreground', 'background'],
    ['чернила на подсветке', 'foreground', 'muted'],
    ['приглушённые чернила на листе', 'muted-foreground', 'card'],
    ['приглушённые чернила на поле', 'muted-foreground', 'background'],
    ['приглушённые чернила на подсветке', 'muted-foreground', 'muted'],
    ['главная кнопка', 'primary-foreground', 'primary'],
    ['синий действия на листе (ссылки)', 'primary', 'card'],
    ['синий действия на поле (ссылка «назад», «Показать все»)', 'primary', 'background'],
    [
      'синий действия на подсветке (ссылка в строке под указателем и в раскрытой строке)',
      'primary',
      'muted',
    ],
    ['второстепенная кнопка', 'secondary-foreground', 'secondary'],
    ['плашка «Выполнено»', 'success-ink', 'success-tint'],
    ['плашка «Отклонено»', 'destructive-ink', 'destructive-tint'],
    ['плашка «Закрыто без подтверждения»', 'closed-ink', 'closed-tint'],
    ['плашка «Передаётся», «Принято исполнителем»', 'pending-ink', 'pending-tint'],
    ['текст предупреждения на листе', 'warning-ink', 'card'],
    ['красный текст на листе', 'destructive-ink', 'card'],
    ['зелёный текст на листе', 'success-ink', 'card'],
    ['счётчик требующего действия', 'counter-foreground', 'counter'],
    ['название и имя в шапке', 'shell-foreground', 'shell'],
  ])('текст: %s — не ниже 4,5:1', (_, text, background) => {
    expect(contrast(color(text), color(background))).toBeGreaterThanOrEqual(4.5);
  });

  it('текст в тонированных блоках внимания (5 %) — не ниже 4,5:1', () => {
    for (const [ink, tint] of [
      ['foreground', 'destructive'],
      ['foreground', 'warning'],
      ['foreground', 'success'],
      ['destructive-ink', 'destructive'],
      ['warning-ink', 'warning'],
      ['success-ink', 'success'],
    ] as const) {
      const block = over(color(tint), 0.05, color('card'));
      expect(contrast(color(ink), block), `${ink} на ${tint} 5 %`).toBeGreaterThanOrEqual(4.5);
    }
    // Янтарная плашка риска: тёмный янтарный на янтарном 12 %.
    const amberChip = over(color('warning'), 0.12, color('card'));
    expect(contrast(color('warning-ink'), amberChip)).toBeGreaterThanOrEqual(4.5);
    // Опасная кнопка: красные чернила на красном 10 %.
    const dangerButton = over(color('destructive'), 0.1, color('card'));
    expect(contrast(color('destructive-ink'), dangerButton)).toBeGreaterThanOrEqual(4.5);
  });

  // Блок внимания на странице стоит прямо на поле: тон 5 % ложится на голубовато-серое, а не
  // на белое — так «Требуют моего действия», блок статуса карточки и блок отклонённого задания
  // над формой исправленного.
  it('текст и ссылки в тонированных блоках на поле — не ниже 4,5:1', () => {
    for (const tint of ['destructive', 'warning', 'success'] as const) {
      const block = over(color(tint), 0.05, color('background'));
      for (const ink of ['foreground', 'muted-foreground', 'primary', `${tint}-ink`]) {
        expect(
          contrast(color(ink), block),
          `${ink} на ${tint} 5 % поверх поля`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  // Карточка инициатора «Закрыто без подтверждения» с предупреждением — сама янтарный блок:
  // слово статуса в заголовке серыми чернилами закрытого лежит на янтарном 5 % поверх поля.
  it('статус «Закрыто без подтверждения» в янтарном блоке на поле — не ниже 4,5:1', () => {
    const block = over(color('warning'), 0.05, color('background'));
    expect(contrast(color('closed-ink'), block)).toBeGreaterThanOrEqual(4.5);
  });

  it('шапка: пункты (белый 80 %) и подписи (белый 62 %) — не ниже 4,5:1', () => {
    const shell = color('shell');
    expect(contrast(over(white, 0.8, shell), shell)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(over(white, 0.62, shell), shell)).toBeGreaterThanOrEqual(4.5);
    // «Выйти» — белый текст на белом 12 % поверх шапки.
    expect(contrast(white, over(white, 0.12, shell))).toBeGreaterThanOrEqual(4.5);
  });

  it.each([
    ['рамка поля ввода на листе', 'input', 'card'],
    ['рамка поля ввода на поле', 'input', 'background'],
    ['значок «Выполнено»', 'success', 'card'],
    ['значок «Отклонено»', 'destructive', 'card'],
    ['значок предупреждения', 'warning', 'card'],
    ['текущий раздел в шапке', 'shell-current', 'shell'],
  ])('рамка и значок: %s — не ниже 3:1', (_, mark, background) => {
    expect(contrast(color(mark), color(background))).toBeGreaterThanOrEqual(3);
  });
});
