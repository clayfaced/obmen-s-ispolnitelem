import { sql } from 'kysely';
import type { Database } from '../db/database.js';

export interface RecipientSeed {
  /** Вымышленный код: уходит исполнителю в содержании выплаты. */
  code: string;
  name: string;
}

/**
 * Справочник получателей: вымышленные организации и предприниматели (ADR-0001, ADR-0015).
 * Совпадения с настоящими названиями случайны. Коды держать неизменными: на них ссылаются
 * демо-данные и список заблокированных получателей эмулятора.
 */
export const DEMO_RECIPIENTS: readonly RecipientSeed[] = [
  { code: 'RCP-001', name: 'ООО «Северный ветер»' },
  { code: 'RCP-002', name: 'АО «Речные линии»' },
  { code: 'RCP-003', name: 'ООО «Тёплый дом»' },
  { code: 'RCP-004', name: 'ИП Горбунов Артём Васильевич' },
  { code: 'RCP-005', name: 'ООО «Кедровая падь»' },
  { code: 'RCP-006', name: 'АО «Зелёная долина»' },
  { code: 'RCP-007', name: 'ООО «Сокол-Логистик»' },
  { code: 'RCP-008', name: 'ИП Белкина Ольга Сергеевна' },
  { code: 'RCP-009', name: 'ООО «Полярная звезда»' },
  { code: 'RCP-010', name: 'АО «Уральские мастерские»' },
  { code: 'RCP-011', name: 'ООО «Медовый луг»' },
  { code: 'RCP-012', name: 'ООО «Светлый город»' },
  { code: 'RCP-013', name: 'ИП Журавлёв Денис Павлович' },
  { code: 'RCP-014', name: 'АО «Балтийский причал»' },
  { code: 'RCP-015', name: 'ООО «Лесная тропа»' },
  { code: 'RCP-016', name: 'ООО «Новая мельница»' },
  { code: 'RCP-017', name: 'НКО «Фонд «Добрые соседи»' },
  { code: 'RCP-018', name: 'ООО «Кварц-Строй»' },
  { code: 'RCP-019', name: 'ИП Миронова Елена Андреевна' },
  { code: 'RCP-020', name: 'АО «Степной элеватор»' },
  { code: 'RCP-021', name: 'ООО «Горный ключ»' },
  { code: 'RCP-022', name: 'ООО «Белые ночи»' },
  { code: 'RCP-023', name: 'ООО «Ясная поляна-Агро»' },
  { code: 'RCP-024', name: 'ИП Тихонов Роман Игоревич' },
  { code: 'RCP-025', name: 'АО «Волжская верфь»' },
  { code: 'RCP-026', name: 'ООО «Северное сияние»' },
  { code: 'RCP-027', name: 'ООО «Печатный двор»' },
  { code: 'RCP-028', name: 'ООО «Сибирская артель»' },
  { code: 'RCP-029', name: 'ИП Ершова Наталья Викторовна' },
  { code: 'RCP-030', name: 'АО «Морской терминал»' },
];

/**
 * Заполняет справочник получателей, если он пуст. Запускается в `migrate` после миграций,
 * в любом профиле: редактирования справочника в приложении нет. Возвращает число созданных строк.
 */
export async function seedRecipients(db: Database): Promise<number> {
  const existing = await db
    .selectFrom('recipients')
    .select(sql<number>`1`.as('one'))
    .limit(1)
    .executeTakeFirst();
  if (existing !== undefined) return 0;

  const inserted = await db
    .insertInto('recipients')
    .values(DEMO_RECIPIENTS.map(({ code, name }) => ({ code, name })))
    .onConflict((oc) => oc.column('code').doNothing())
    .returning('id')
    .execute();
  return inserted.length;
}
