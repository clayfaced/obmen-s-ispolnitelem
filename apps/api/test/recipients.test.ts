import { recipientListSchema } from '@obmen/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { http } from './support/http.js';
import { DEMO_LOGINS, signIn } from './support/session.js';
import { startTestApi, type TestApi } from './support/test-api.js';

describe('Справочник получателей: GET /api/recipients', () => {
  let api: TestApi;
  let initiator: string;

  beforeAll(async () => {
    api = await startTestApi();
    initiator = await signIn(api.app, DEMO_LOGINS.initiator);
  });

  afterAll(async () => {
    await api.close();
  });

  async function search(q?: string) {
    const response = await http(api.app)
      .get('/api/recipients')
      .query(q === undefined ? {} : { q })
      .set('Cookie', initiator);
    expect(response.status).toBe(200);
    return recipientListSchema.parse(response.body).items.map((item) => item.name);
  }

  it('без строки поиска отдаёт весь справочник по алфавиту: около 30 вымышленных получателей', async () => {
    const names = await search();

    expect(names.length).toBeGreaterThanOrEqual(25);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'ru')));
  });

  it('ищет по части названия без учёта регистра', async () => {
    expect(await search('СЕВЕРН')).toEqual(['ООО «Северное сияние»', 'ООО «Северный ветер»']);
    expect(await search('  верфь ')).toEqual(['АО «Волжская верфь»']);
  });

  it('символы шаблона LIKE ищутся как обычные символы', async () => {
    expect(await search('%')).toEqual([]);
    expect(await search('_')).toEqual([]);
  });

  it('без сессии — 401, оператору справочник тоже доступен', async () => {
    const anonymous = await http(api.app).get('/api/recipients');
    const operator = await http(api.app)
      .get('/api/recipients')
      .set('Cookie', await signIn(api.app, DEMO_LOGINS.operator));

    expect(anonymous.status).toBe(401);
    expect(operator.status).toBe(200);
  });
});
