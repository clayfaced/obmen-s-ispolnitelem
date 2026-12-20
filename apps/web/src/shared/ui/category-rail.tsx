import { cn } from 'cn';
import { type ReactNode, useId } from 'react';
import { Link } from 'react-router';
import { Hint } from '@/shared/ui/hint';
import { Separator } from '@/shared/ui/separator';

const countFormat = new Intl.NumberFormat('ru-RU');

/**
 * Раскладка страницы с рельсой (DESIGN.md, «Layout → Рельса слева»): с 1280 px рельса — колонка
 * 16rem слева, промежуток 24 px; уже — рельса строкой над таблицей. Первый ребёнок — рельса,
 * второй — содержимое страницы.
 */
export function RailLayout({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        'grid gap-4 xl:grid-cols-[16rem_minmax(0,1fr)] xl:items-start xl:gap-6',
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * Рельса категорий со счётчиками (DESIGN.md, «Рельса причин»): очередь, неразобранные сообщения,
 * запуск сверки. Пункты — ссылки на ту же страницу с фильтром в адресе: «назад» возвращает
 * прежний выбор. С 1280 px — колонка, уже — строка с переносом.
 */
export function CategoryRail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <nav
      aria-label={label}
      className="flex flex-wrap items-center gap-1 text-sm xl:flex-col xl:flex-nowrap xl:items-stretch xl:gap-0.5"
    >
      {children}
    </nav>
  );
}

/**
 * Группа пунктов с подписью 12 px приглушёнными чернилами («Снимает оператор»). Над подписью
 * отступ больше, чем под ней. В строке над таблицей подпись остаётся только для экранного
 * диктора, группы разделены чертой. Без подписи — просто отделённый блок пунктов.
 */
export function RailGroup({ label, children }: { label?: string; children: ReactNode }) {
  const headingId = useId();
  const className =
    'flex flex-wrap items-center gap-1 max-xl:border-l max-xl:pl-1 xl:flex-col xl:items-stretch xl:gap-0.5 xl:pt-3';
  if (label === undefined) return <div className={className}>{children}</div>;
  return (
    <section aria-labelledby={headingId} className={className}>
      <h2 id={headingId} className="px-2 pb-1 text-xs text-muted-foreground max-xl:sr-only">
        {label}
      </h2>
      {children}
    </section>
  );
}

/** Черта между частями рельсы в колонке; в строке над таблицей её роль играет черта группы. */
export function RailSeparator() {
  return <Separator className="my-2 max-xl:hidden" />;
}

interface RailItemProps {
  /** Адрес той же страницы с фильтром этого пункта. */
  to: string;
  /** Значок 16 px: `<LayersIcon aria-hidden />` или своя отметка с `aria-label`. */
  icon: ReactNode;
  label: string;
  /** Число по правому краю; пока неизвестно — `undefined`, место остаётся пустым. */
  count: number | undefined;
  /** Выбранный пункт: подсветка и 500. */
  active: boolean;
  /** Пояснение в подсказке при наведении и по фокусу. */
  hint?: ReactNode;
  /**
   * В строке над таблицей (уже 1280 px) у невыбранного пункта видны только значок и число,
   * подпись — в подсказке. Для рельс с длинным списком, которому иначе нужна не одна строка.
   */
  compact?: boolean;
}

/**
 * Пункт рельсы — тихий (ghost): значок, подпись, счётчик табличными цифрами по правому краю.
 * Выбранный — подсветка и 500, пункт с нулём — приглушён. Подпись не обрезается: длинная
 * переносится на вторую строку.
 */
export function RailItem({ to, icon, label, count, active, hint, compact = false }: RailItemProps) {
  const link = (
    <Link
      to={to}
      aria-current={active ? 'true' : undefined}
      className={cn(
        'flex items-center gap-2 rounded-lg px-2 py-1.5 outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 [&_svg]:size-4 [&_svg]:shrink-0',
        active ? 'bg-muted font-medium' : 'hover:bg-muted',
        count === 0 && !active && 'text-muted-foreground',
      )}
    >
      {icon}
      <span
        className={cn(
          'min-w-0 leading-tight max-xl:whitespace-nowrap',
          compact && !active && 'max-xl:sr-only',
        )}
      >
        {label}
      </span>
      <span className="ml-auto pl-1 tabular-nums">
        {count === undefined ? '' : countFormat.format(count)}
      </span>
    </Link>
  );
  if (hint === undefined && !compact) return link;
  return (
    <Hint
      side="right"
      hint={
        <span>
          {compact && <span className="font-medium xl:hidden">{label}. </span>}
          {hint}
        </span>
      }
    >
      {link}
    </Hint>
  );
}
