import type { Migration } from 'kysely/migration';
import * as m0001 from './0001-trebuetsya-postgres-18.js';
import * as m0002 from './0002-polzovateli-i-sessii.js';
import * as m0003 from './0003-spravochnik-poluchatelej.js';
import * as m0004 from './0004-zadaniya.js';
import * as m0005 from './0005-zhurnal-dejstvij.js';

/**
 * Все миграции по порядку. Имя задаёт порядок применения, поэтому начинается с номера.
 * Новая миграция — новый файл и новая строка здесь; применённые миграции не меняются.
 */
export const migrations: Record<string, Migration> = {
  '0001-trebuetsya-postgres-18': m0001,
  '0002-polzovateli-i-sessii': m0002,
  '0003-spravochnik-poluchatelej': m0003,
  '0004-zadaniya': m0004,
  '0005-zhurnal-dejstvij': m0005,
};
