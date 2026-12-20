import { taskNumberParamSchema } from '@obmen/contracts';

/** Номер задания из адреса карточки по правилу контрактов; не номер — `null` («Задание не найдено»). */
export function parseTaskNumber(param: string | undefined): number | null {
  return taskNumberParamSchema.safeParse(param).data ?? null;
}
