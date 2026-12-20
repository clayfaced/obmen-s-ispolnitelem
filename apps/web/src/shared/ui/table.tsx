import type * as React from 'react';
import { cn } from 'cn';

/**
 * Таблицы: белый лист, 13 px, табличные цифры, ячейка 5/8 px, заголовок 36 px 13/500
 * приглушёнными чернилами, разделитель строк — линия. Под указателем и у раскрытой строки
 * (`aria-expanded` внутри или `data-expanded`) — подсветка; строка в фокусе с клавиатуры
 * (`tabIndex` у `TableRow` или кнопка раскрытия `RowDisclosure` в ней) — полоса 3 px чернилами
 * у первой ячейки (`focus-stripe`). Строка, которая открывается щелчком, отмечена
 * `data-clickable`: по нему у неё курсор-рука.
 * Обводку листа даёт обёртка страницы (`rounded-lg border`): контейнер наследует её скругление.
 */
function Table({ className, ...props }: React.ComponentProps<'table'>) {
  return (
    <div
      data-slot="table-container"
      className="relative w-full overflow-x-auto rounded-[inherit] bg-card"
    >
      <table
        data-slot="table"
        className={cn('type-table w-full caption-bottom', className)}
        {...props}
      />
    </div>
  );
}

function TableHeader({ className, ...props }: React.ComponentProps<'thead'>) {
  return <thead data-slot="table-header" className={cn('[&_tr]:border-b', className)} {...props} />;
}

function TableBody({ className, ...props }: React.ComponentProps<'tbody'>) {
  return (
    <tbody
      data-slot="table-body"
      className={cn('[&_tr:last-child]:border-0', className)}
      {...props}
    />
  );
}

function TableFooter({ className, ...props }: React.ComponentProps<'tfoot'>) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn('border-t bg-muted/50 font-medium [&>tr]:last:border-b-0', className)}
      {...props}
    />
  );
}

function TableRow({ className, ...props }: React.ComponentProps<'tr'>) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        'group/row border-b outline-none hover:bg-muted has-aria-expanded:bg-muted data-expanded:bg-muted data-[state=selected]:bg-muted',
        className,
      )}
      {...props}
    />
  );
}

function TableHead({ className, ...props }: React.ComponentProps<'th'>) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        'h-9 px-2 text-left align-middle font-medium whitespace-nowrap text-muted-foreground [&:has([role=checkbox])]:pr-0',
        className,
      )}
      {...props}
    />
  );
}

function TableCell({ className, ...props }: React.ComponentProps<'td'>) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        'px-2 py-[5px] align-middle whitespace-nowrap first:group-focus-visible/row:focus-stripe first:group-has-[[data-slot=row-disclosure]:focus-visible]/row:focus-stripe [&:has([role=checkbox])]:pr-0',
        className,
      )}
      {...props}
    />
  );
}

function TableCaption({ className, ...props }: React.ComponentProps<'caption'>) {
  return (
    <caption
      data-slot="table-caption"
      className={cn('mt-4 text-sm text-muted-foreground', className)}
      {...props}
    />
  );
}

export { Table, TableHeader, TableBody, TableFooter, TableHead, TableRow, TableCell, TableCaption };
