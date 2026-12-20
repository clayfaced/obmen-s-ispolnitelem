import type { ReactNode } from 'react';

/**
 * Рамка страницы «Новое задание» во всех её состояниях: заголовок страницы на поле и под ним
 * блоки шириной формы. Заголовок виден и пока грузится отклонённое задание, и при ошибке.
 */
export function NewTaskFrame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex w-full max-w-xl flex-col gap-4">
      <h1 className="type-page-title font-semibold">{title}</h1>
      {children}
    </div>
  );
}

export const NEW_TASK_TITLE = 'Новое задание';
export const CORRECTED_TASK_TITLE = 'Исправленное задание';
