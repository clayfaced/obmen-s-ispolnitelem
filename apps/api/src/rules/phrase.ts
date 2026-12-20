/**
 * Причина исполнителя внутри нашей фразы после двоеточия — со строчной буквы (F52): «Исполнитель
 * отказал: получатель заблокирован». Исполнитель пишет причину отдельным предложением, с заглавной.
 * Аббревиатура в начале («ИНН получателя неверен», две заглавные подряд) остаётся как есть.
 * В самом задании и в сведениях текст хранится как пришёл.
 */
export function afterColon(text: string): string {
  const [first, second] = text;
  if (first === undefined) return text;
  if (second !== undefined && second !== second.toLowerCase()) return text;
  return first.toLowerCase() + text.slice(1);
}
