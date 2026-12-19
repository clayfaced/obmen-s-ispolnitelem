import { Inject, Injectable } from '@nestjs/common';
import {
  type InitiatorList,
  type OperatorTaskList,
  type OperatorTaskListQuery,
  type OperatorTaskSortField,
  parseSort,
  type TechState,
} from '@obmen/contracts';
import { DATABASE } from '../db/database.module.js';
import type { Database } from '../db/database.js';
import type { TechState as DbTechState } from '../db/schema.generated.js';
import { escapeLike } from '../recipients/recipients.service.js';
import {
  STATUS_LABELS,
  TECH_STATE_LABELS,
  type TechState as RulesTechState,
} from '../rules/index.js';

// Технические состояния ядра, БД и контрактов — одни и те же значения: иначе ошибка компиляции.
type SameValues<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const techStatesMatch: [
  SameValues<RulesTechState, DbTechState>,
  SameValues<RulesTechState, TechState>,
] = [true, true];
void techStatesMatch;

/** Столбец сортировки для каждого поля. Статус — enum: порядок значений задаёт порядок строк. */
const SORT_COLUMNS = {
  number: 't.number',
  updatedAt: 't.updated_at',
  amount: 't.amount_kopecks',
  status: 't.status',
} as const satisfies Record<OperatorTaskSortField, string>;

/**
 * «Все задания» оператора: задания всех инициаторов с серверными страницами, сортировкой
 * и фильтрами (ADR-0002, ADR-0021, ADR-0026). Рассчитан на 5000 заданий и опрос раз в 5 с.
 */
@Injectable()
export class OperatorTaskListService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async list(query: OperatorTaskListQuery): Promise<OperatorTaskList> {
    const filtered = this.db
      .selectFrom('tasks as t')
      .innerJoin('recipients as r', 'r.id', 't.recipient_id')
      .innerJoin('users as u', 'u.id', 't.initiator_id')
      .$if(query.number !== undefined, (qb) => qb.where('t.number', '=', query.number ?? 0))
      .$if(query.operationKey !== undefined, (qb) =>
        qb.where('t.operation_key', '=', query.operationKey ?? ''),
      )
      .$if(query.initiatorId !== undefined, (qb) =>
        qb.where('t.initiator_id', '=', query.initiatorId ?? 0),
      )
      .$if(query.recipient !== undefined, (qb) =>
        qb.where((eb) => {
          const pattern = `%${escapeLike(query.recipient ?? '')}%`;
          return eb.or([eb('r.name', 'ilike', pattern), eb('r.code', 'ilike', pattern)]);
        }),
      )
      .$if(query.status !== undefined && query.status.length > 0, (qb) =>
        qb.where('t.status', 'in', query.status ?? []),
      )
      .$if(query.techState !== undefined && query.techState.length > 0, (qb) =>
        qb.where('t.tech_state', 'in', query.techState ?? []),
      )
      .$if(query.from !== undefined, (qb) =>
        qb.where('t.created_at', '>=', new Date(query.from ?? '')),
      )
      .$if(query.to !== undefined, (qb) => qb.where('t.created_at', '<', new Date(query.to ?? '')))
      .$if(query.closedByOperator, (qb) => qb.where('t.ever_closed', '=', true));

    const { field, desc } = parseSort(query.sort);
    const direction = desc ? 'desc' : 'asc';

    const [rows, count] = await Promise.all([
      filtered
        .select([
          't.number',
          't.operation_key',
          't.created_at',
          't.updated_at',
          't.amount_kopecks',
          't.status',
          't.tech_state',
          't.tech_state_since',
          't.ever_closed',
          'u.id as initiator_id',
          'u.display_name as initiator_name',
          'r.id as recipient_id',
          'r.code as recipient_code',
          'r.name as recipient_name',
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
        operationKey: row.operation_key,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
        initiator: { id: row.initiator_id, name: row.initiator_name },
        recipient: { id: row.recipient_id, code: row.recipient_code, name: row.recipient_name },
        amountKopecks: Number(row.amount_kopecks),
        status: row.status,
        statusLabel: STATUS_LABELS[row.status],
        techState: row.tech_state,
        techStateLabel: TECH_STATE_LABELS[row.tech_state],
        techStateSince: row.tech_state_since.toISOString(),
        closedByOperator: row.ever_closed,
      })),
      total: Number(count.total),
      page: query.page,
      size: query.size,
    };
  }

  /** Инициаторы для фильтра «Всех заданий», по имени. */
  async initiators(): Promise<InitiatorList> {
    const rows = await this.db
      .selectFrom('users')
      .select(['id', 'display_name'])
      .where('role', '=', 'initiator')
      .orderBy('display_name')
      .orderBy('id')
      .execute();
    return { items: rows.map((row) => ({ id: row.id, name: row.display_name })) };
  }
}
