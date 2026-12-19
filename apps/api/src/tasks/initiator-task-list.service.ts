import { Inject, Injectable } from '@nestjs/common';
import {
  type InitiatorCounters,
  type InitiatorTaskList,
  type InitiatorTaskListQuery,
  type InitiatorTaskSortField,
  parseSort,
} from '@obmen/contracts';
import { type ExpressionBuilder, sql } from 'kysely';
import { DATABASE } from '../db/database.module.js';
import type { Database } from '../db/database.js';
import type { DB } from '../db/schema.generated.js';
import { escapeLike } from '../recipients/recipients.service.js';
import { STATUS_LABELS } from '../rules/index.js';

/** Наибольший номер задания: столбец `integer`. */
const MAX_TASK_NUMBER = 2_147_483_647;

/** Столбец сортировки для каждого поля. Статус — enum: порядок значений задаёт порядок строк. */
const SORT_COLUMNS = {
  number: 't.number',
  updatedAt: 't.updated_at',
  amount: 't.amount_kopecks',
  status: 't.status',
} as const satisfies Record<InitiatorTaskSortField, string>;

type TaskScope = ExpressionBuilder<DB & { t: DB['tasks'] }, 't'>;

/**
 * «Требует моего действия»: «Отклонено», и исправленного задания, которое его заменяет, нет
 * (ADR-0011). То же условие у фильтра, отметки строки и счётчика.
 */
function needsAction(eb: TaskScope) {
  return eb.and([
    eb('t.status', '=', 'rejected'),
    eb.not(
      eb.exists(
        eb
          .selectFrom('tasks as replacement')
          .select(sql.lit(1).as('one'))
          .whereRef('replacement.replaces_number', '=', 't.number'),
      ),
    ),
  ]);
}

/** Номер задания из строки поиска: «1024», «№ 1024», «№1024». Не номер — `null`. */
function taskNumberIn(q: string): number | null {
  const digits = /^№?\s*(\d{1,10})$/.exec(q)?.[1];
  if (digits === undefined) return null;
  const number = Number(digits);
  return number >= 1 && number <= MAX_TASK_NUMBER ? number : null;
}

/**
 * «Мои задания»: список своих заданий с серверными страницами, сортировкой и фильтрами и
 * счётчик «Требуют моего действия» (ADR-0002, ADR-0021, ADR-0026). Каждый запрос содержит
 * условие по инициатору: чужих заданий для него нет.
 */
@Injectable()
export class InitiatorTaskListService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async list(initiatorId: number, query: InitiatorTaskListQuery): Promise<InitiatorTaskList> {
    const filtered = this.db
      .selectFrom('tasks as t')
      .innerJoin('recipients as r', 'r.id', 't.recipient_id')
      .where('t.initiator_id', '=', initiatorId)
      .$if(query.status !== undefined && query.status.length > 0, (qb) =>
        qb.where('t.status', 'in', query.status ?? []),
      )
      .$if(query.from !== undefined, (qb) =>
        qb.where('t.created_at', '>=', new Date(query.from ?? '')),
      )
      .$if(query.to !== undefined, (qb) => qb.where('t.created_at', '<', new Date(query.to ?? '')))
      .$if(query.q !== undefined, (qb) =>
        qb.where((eb) => {
          const q = query.q ?? '';
          const byName = eb('r.name', 'ilike', `%${escapeLike(q)}%`);
          const number = taskNumberIn(q);
          return number === null ? byName : eb.or([eb('t.number', '=', number), byName]);
        }),
      )
      .$if(query.needsAction, (qb) => qb.where(needsAction));

    const { field, desc } = parseSort(query.sort);
    const direction = desc ? 'desc' : 'asc';

    const [rows, count] = await Promise.all([
      filtered
        .select((eb) => [
          't.number',
          't.created_at',
          't.updated_at',
          't.amount_kopecks',
          't.status',
          'r.id as recipient_id',
          'r.code as recipient_code',
          'r.name as recipient_name',
          needsAction(eb).as('action_required'),
        ])
        .orderBy(SORT_COLUMNS[field], direction)
        // Равные значения: сначала недавно изменённые, затем по номеру, чтобы порядок строк
        // не менялся от запроса к запросу и страницы не теряли и не повторяли строки.
        .$if(field === 'updatedAt', (qb) => qb.orderBy('t.number', direction))
        .$if(field === 'amount' || field === 'status', (qb) =>
          qb.orderBy('t.updated_at', 'desc').orderBy('t.number', 'desc'),
        )
        .limit(query.size)
        .offset((query.page - 1) * query.size)
        .execute(),
      filtered.select((eb) => eb.fn.countAll<string>().as('total')).executeTakeFirstOrThrow(),
    ]);

    return {
      items: rows.map((row) => ({
        number: row.number,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
        recipient: { id: row.recipient_id, code: row.recipient_code, name: row.recipient_name },
        amountKopecks: Number(row.amount_kopecks),
        status: row.status,
        statusLabel: STATUS_LABELS[row.status],
        // PostgreSQL отдаёт логическое значение; тип Kysely для условий шире: SqlBool.
        actionRequired: row.action_required === true,
      })),
      total: Number(count.total),
      page: query.page,
      size: query.size,
    };
  }

  /** Счётчик «Требуют моего действия»: частичный индекс по «Отклонено» (ADR-0021). */
  async counters(initiatorId: number): Promise<InitiatorCounters> {
    const row = await this.db
      .selectFrom('tasks as t')
      .where('t.initiator_id', '=', initiatorId)
      .where(needsAction)
      .select((eb) => eb.fn.countAll<string>().as('needs_action'))
      .executeTakeFirstOrThrow();
    return { needsAction: Number(row.needs_action) };
  }
}
