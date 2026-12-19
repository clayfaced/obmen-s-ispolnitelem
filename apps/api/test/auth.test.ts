import type { DemoAccountsResponse } from '@obmen/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { http } from './support/http.js';
import { DEMO_LOGINS, sessionCookie, signIn } from './support/session.js';
import { startTestApi, type TestApi } from './support/test-api.js';

describe('Вход, сессия и выход', () => {
  let api: TestApi;

  beforeAll(async () => {
    api = await startTestApi();
  });

  afterAll(async () => {
    await api.close();
  });

  it('вход по логину и паролю ставит cookie сессии, и по ней API узнаёт пользователя', async () => {
    const login = await http(api.app)
      .post('/api/auth/login')
      .send({ login: 'sokolova', password: 'demo' });

    expect(login.status).toBe(200);
    expect(login.body).toEqual({
      id: expect.any(Number) as unknown,
      login: 'sokolova',
      displayName: 'Анна Соколова',
      role: 'initiator',
    });

    const me = await http(api.app)
      .get('/api/auth/me')
      .set('Cookie', sessionCookie(login.headers['set-cookie']));

    expect(me.status).toBe(200);
    expect(me.body).toEqual(login.body);
  });

  it('cookie сессии недоступна скриптам страницы и не уходит на другие сайты', async () => {
    const login = await http(api.app)
      .post('/api/auth/login')
      .send({ login: 'mironov', password: 'demo' });

    const cookie = [login.headers['set-cookie']].flat().join('\n');
    expect(cookie).toMatch(/^obmen_session=[\w-]{43};/);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain('Path=/');
    // На http://localhost cookie без Secure, иначе браузер её не вернёт.
    expect(cookie).not.toContain('Secure');
  });

  it.each([
    ['неверный пароль', { login: 'sokolova', password: 'не тот' }],
    ['неизвестный логин', { login: 'nobody', password: 'demo' }],
  ])('%s — 401 invalid_credentials без cookie сессии', async (_, credentials) => {
    const response = await http(api.app).post('/api/auth/login').send(credentials);

    expect(response.status).toBe(401);
    expect(response.body).toEqual({
      code: 'invalid_credentials',
      message: 'Неверный логин или пароль',
    });
    expect(response.headers['set-cookie']).toBeUndefined();
  });

  it('пустой логин и пароль — 400 validation_error с полями', async () => {
    const response = await http(api.app)
      .post('/api/auth/login')
      .send({ login: '  ', password: '' });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      code: 'validation_error',
      message: 'Введите логин; Введите пароль',
      details: {
        issues: [
          { path: ['login'], message: 'Введите логин' },
          { path: ['password'], message: 'Введите пароль' },
        ],
      },
    });
  });

  it('тело входа — не JSON: 400 validation_error', async () => {
    const response = await http(api.app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"login": ');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ code: 'validation_error', message: 'Тело запроса — не JSON' });
  });

  it('без сессии /api/auth/me — 401 unauthorized', async () => {
    const response = await http(api.app).get('/api/auth/me');

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ code: 'unauthorized', message: 'Войдите в систему' });
  });

  it('выход удаляет сессию: прежний токен больше не действует', async () => {
    const login = await http(api.app)
      .post('/api/auth/login')
      .send({ login: 'lebedev', password: 'demo' });
    const cookie = sessionCookie(login.headers['set-cookie']);

    const logout = await http(api.app)
      .post('/api/auth/logout')
      .set('Cookie', cookie)
      .set('Content-Type', 'application/json');
    const me = await http(api.app).get('/api/auth/me').set('Cookie', cookie);

    expect(logout.status).toBe(204);
    expect([logout.headers['set-cookie']].flat().join('\n')).toMatch(
      /^obmen_session=;.*Expires=Thu, 01 Jan 1970/,
    );
    expect(me.status).toBe(401);
  });

  it('повторный вход в том же браузере закрывает прежнюю сессию', async () => {
    const first = await http(api.app)
      .post('/api/auth/login')
      .send({ login: 'kovaleva', password: 'demo' });
    const firstCookie = sessionCookie(first.headers['set-cookie']);

    const second = await http(api.app)
      .post('/api/auth/login')
      .set('Cookie', firstCookie)
      .send({ login: 'belova', password: 'demo' });
    const firstMe = await http(api.app).get('/api/auth/me').set('Cookie', firstCookie);
    const secondMe = await http(api.app)
      .get('/api/auth/me')
      .set('Cookie', sessionCookie(second.headers['set-cookie']));

    expect(firstMe.status).toBe(401);
    expect(secondMe.body).toMatchObject({ login: 'belova', role: 'operator' });
  });

  it('в демо-профиле список демо-доступов: три инициатора и два оператора, все входят', async () => {
    const response = await http(api.app).get('/api/auth/demo-accounts');

    expect(response.status).toBe(200);
    const { password, accounts } = response.body as DemoAccountsResponse;
    expect(accounts.filter((account) => account.role === 'initiator')).toHaveLength(3);
    expect(accounts.filter((account) => account.role === 'operator')).toHaveLength(2);
    for (const account of accounts) {
      const login = await http(api.app)
        .post('/api/auth/login')
        .send({ login: account.login, password });
      expect(login.body).toEqual({ id: expect.any(Number) as unknown, ...account });
    }
  });
});

describe('Рабочий профиль', () => {
  let api: TestApi;

  beforeAll(async () => {
    api = await startTestApi({ env: { APP_PROFILE: 'production' } });
  });

  afterAll(async () => {
    await api.close();
  });

  it('списка демо-доступов нет: 404 not_found', async () => {
    const response = await http(api.app).get('/api/auth/demo-accounts');

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ code: 'not_found', message: 'Не найдено' });
  });
});

describe('Сессия скользящая', () => {
  let api: TestApi;

  beforeAll(async () => {
    api = await startTestApi({ env: { SESSION_IDLE_TIMEOUT_SECONDS: '3' } });
  });

  afterAll(async () => {
    await api.close();
  });

  it('обращения продлевают сессию, а без обращений дольше срока она истекает', async () => {
    const cookie = await signIn(api.app, DEMO_LOGINS.operator);
    const me = () => http(api.app).get('/api/auth/me').set('Cookie', cookie);

    // Срок — 3 с, обращения идут через 1,2 с: до истечения остаётся 1,8 с на сам запрос даже
    // на медленной машине. Задержка запроса только удлиняет паузы, поэтому истечение после
    // 3,5 с без обращений от неё не зависит.
    for (let i = 0; i < 3; i++) {
      await sleep(1200);
      expect((await me()).status).toBe(200);
    }
    // С входа прошло больше 3 с, но последнее обращение было 1,2 с назад — сессия жива.
    await sleep(3500);
    expect((await me()).status).toBe(401);
  });
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
