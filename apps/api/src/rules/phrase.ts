/**
 * Наш текст, вставленный в другую фразу после двоеточия или точки с запятой, — со строчной буквы:
 * «Сверка не завершена: исполнитель не отдал список операций». Свои сводки и итоги пишутся
 * с заглавной: они стоят и отдельно. Аббревиатура в начале («ИНН …», две заглавные подряд)
 * остаётся как есть. Текст исполнителя сюда не передают: его приводят цитатой ({@link rejectionPhrase}).
 */
export function afterColon(text: string): string {
  const [first, second] = text;
  if (first === undefined) return text;
  if (second !== undefined && second !== second.toLowerCase()) return text;
  return first.toLowerCase() + text.slice(1);
}

/**
 * Фраза с причиной отказа исполнителя: «Исполнитель отказал: «Получатель заблокирован»». Причина —
 * свободный текст другой стороны, поэтому она идёт цитатой, как пришла: регистр не меняется.
 * Причины нет или она пустая — только начало фразы: «Исполнитель отказал».
 */
export function rejectionPhrase(lead: string, reason: string | null): string {
  const text = reason?.trim() ?? '';
  return text === '' ? lead : `${lead}: «${text}»`;
}
