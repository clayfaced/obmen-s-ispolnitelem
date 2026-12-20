import type { Migration } from 'kysely/migration';
import * as m0001 from './0001-trebuetsya-postgres-18.js';
import * as m0002 from './0002-polzovateli-i-sessii.js';
import * as m0003 from './0003-spravochnik-poluchatelej.js';
import * as m0004 from './0004-zadaniya.js';
import * as m0005 from './0005-zhurnal-dejstvij.js';
import * as m0006 from './0006-obmen-s-ispolnitelem.js';
import * as m0007 from './0007-zhurnal-obmena.js';
import * as m0008 from './0008-vhodyashie-soobsheniya.js';
import * as m0009 from './0009-nachalo-dostavki.js';
import * as m0010 from './0010-broshennye-obmeny.js';
import * as m0011 from './0011-verdikt-protivorechie.js';
import * as m0012 from './0012-svodka-zapisi-ocheredi.js';
import * as m0013 from './0013-razbor-nerazobrannyh.js';
import * as m0014 from './0014-dejstvie-povtorit-sejchas.js';
import * as m0015 from './0015-razbor-zapisi-ocheredi.js';
import * as m0016 from './0016-ekran-zhurnala-dejstvij.js';
import * as m0017 from './0017-sverka.js';
import * as m0018 from './0018-dejstvie-sverka.js';
import * as m0019 from './0019-uzhe-razobrano.js';
import * as m0020 from './0020-rashozhdeniya-v-ocheredi.js';
import * as m0021 from './0021-otkloneno-a-prinyato.js';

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
  '0006-obmen-s-ispolnitelem': m0006,
  '0007-zhurnal-obmena': m0007,
  '0008-vhodyashie-soobsheniya': m0008,
  '0009-nachalo-dostavki': m0009,
  '0010-broshennye-obmeny': m0010,
  '0011-verdikt-protivorechie': m0011,
  '0012-svodka-zapisi-ocheredi': m0012,
  '0013-razbor-nerazobrannyh': m0013,
  '0014-dejstvie-povtorit-sejchas': m0014,
  '0015-razbor-zapisi-ocheredi': m0015,
  '0016-ekran-zhurnala-dejstvij': m0016,
  '0017-sverka': m0017,
  '0018-dejstvie-sverka': m0018,
  '0019-uzhe-razobrano': m0019,
  '0020-rashozhdeniya-v-ocheredi': m0020,
  '0021-otkloneno-a-prinyato': m0021,
};
