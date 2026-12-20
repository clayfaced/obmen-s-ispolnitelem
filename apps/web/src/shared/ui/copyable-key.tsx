import { cn } from 'cn';
import { CheckIcon, CopyIcon } from 'lucide-react';
import { Fragment, useEffect, useState } from 'react';
import { Button } from '@/shared/ui/button';
import { Hint } from '@/shared/ui/hint';

/** Сколько держится отметка «Скопировано». */
const COPIED_MS = 1500;

/**
 * Длинный идентификатор — ключ операции, идентификатор попытки: моноширинным шрифтом,
 * перенос только по дефисам (сами браузеры не переносят дефис между цифрами), рядом — кнопка
 * «Скопировать». Оператор передаёт ключ исполнителю или ищет по нему в «Всех заданиях», поэтому
 * копирование — одним нажатием, а не выделением. Отметку «Скопировано» слышит и экранный диктор.
 */
export function CopyableKey({
  value,
  label,
  tabIndex,
  className,
}: {
  value: string;
  /** Что копирует кнопка: «Скопировать ключ операции». */
  label: string;
  /**
   * Порядок Tab кнопки копирования: в строке таблицы с одной остановкой Tab она доступна только
   * у выбранной строки (`-1` у остальных).
   */
  tabIndex?: number;
  className?: string;
}) {
  const [copied, setCopied] = useState<'done' | 'failed' | null>(null);
  useEffect(() => {
    if (copied === null) return;
    const timer = setTimeout(() => setCopied(null), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied('done');
    } catch {
      setCopied('failed');
    }
  };

  const parts = value.split('-');
  return (
    <span className={cn('inline-flex max-w-full items-start gap-1', className)}>
      <span className="min-w-0 font-mono text-xs leading-5 select-all">
        {parts.map((part, index) => (
          <Fragment key={index}>
            {part}
            {index < parts.length - 1 && (
              <>
                -<wbr />
              </>
            )}
          </Fragment>
        ))}
      </span>
      <Hint hint={copied === 'done' ? 'Скопировано' : label}>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={label}
          tabIndex={tabIndex}
          onClick={() => void copy()}
          className="text-muted-foreground"
        >
          {copied === 'done' ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
        </Button>
      </Hint>
      <span role="status" className="sr-only">
        {copied === 'done' && 'Скопировано'}
        {copied === 'failed' && 'Не удалось скопировать: выделите ключ и скопируйте вручную'}
      </span>
    </span>
  );
}
