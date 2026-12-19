import { Inject, Injectable } from '@nestjs/common';
import type { Recipient } from '@obmen/contracts';
import { DATABASE } from '../db/database.module.js';
import type { Database } from '../db/database.js';

/** Сколько получателей отдаёт поиск: справочник маленький, но ответ не растёт без предела. */
const SEARCH_LIMIT = 50;

@Injectable()
export class RecipientsService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** Получатели, в названии которых есть `q` без учёта регистра; без `q` — все. По алфавиту. */
  async search(q: string | undefined): Promise<Recipient[]> {
    let query = this.db
      .selectFrom('recipients')
      .select(['id', 'code', 'name'])
      .orderBy('name')
      .orderBy('id')
      .limit(SEARCH_LIMIT);
    if (q !== undefined && q !== '') {
      query = query.where('name', 'ilike', `%${escapeLike(q)}%`);
    }
    return query.execute();
  }
}

/** Экранирует символы шаблона LIKE: строку поиска ищем как есть. */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (char) => `\\${char}`);
}
