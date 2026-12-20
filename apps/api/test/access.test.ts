import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CurrentUser, ForRole } from '../src/auth/access.js';
import { http } from './support/http.js';
import { DEMO_LOGINS, signIn } from './support/session.js';
import { startTestApi, type TestApi } from './support/test-api.js';

// Группы маршрутов ролей объявляются так же, как в модулях заданий и очереди:
// `@ForRole(...)` на контроллере. Здесь — по одному маршруту чтения и изменения на группу.
@Controller('initiator/access-probe')
@ForRole('initiator')
class InitiatorProbeController {
  @Get()
  read(@CurrentUser() user: { login: string }) {
    return { group: 'initiator', login: user.login };
  }

  @Post()
  @HttpCode(200)
  write(@Body() body: unknown) {
    return { group: 'initiator', body };
  }
}

@Controller('operator/access-probe')
@ForRole('operator')
class OperatorProbeController {
  @Get()
  read(@CurrentUser() user: { login: string }) {
    return { group: 'operator', login: user.login };
  }
}

/** Маршрут, который забыли объявить: guard его не пропускает. */
@Controller('forgotten-probe')
class UndeclaredProbeController {
  @Get()
  read() {
    return { open: true };
  }
}

describe('Доступ к группам маршрутов ролей', () => {
  let api: TestApi;
  let initiator: string;
  let operator: string;

  beforeAll(async () => {
    api = await startTestApi({
      controllers: [InitiatorProbeController, OperatorProbeController, UndeclaredProbeController],
    });
    initiator = await signIn(api.app, DEMO_LOGINS.initiator);
    operator = await signIn(api.app, DEMO_LOGINS.operator);
  });

  afterAll(async () => {
    await api.close();
  });

  it('пользователь своей роли проходит, и обработчик знает, кто он', async () => {
    const asInitiator = await http(api.app)
      .get('/api/initiator/access-probe')
      .set('Cookie', initiator);
    const asOperator = await http(api.app)
      .get('/api/operator/access-probe')
      .set('Cookie', operator);

    expect(asInitiator.status).toBe(200);
    expect(asInitiator.body).toEqual({ group: 'initiator', login: DEMO_LOGINS.initiator });
    expect(asOperator.status).toBe(200);
    expect(asOperator.body).toEqual({ group: 'operator', login: DEMO_LOGINS.operator });
  });

  it.each(['/api/initiator/access-probe', '/api/operator/access-probe'])(
    'без сессии %s — 401 unauthorized',
    async (path) => {
      const response = await http(api.app).get(path);

      expect(response.status).toBe(401);
      expect(response.body).toEqual({ code: 'unauthorized', message: 'Войдите в систему' });
    },
  );

  it('с поддельным или чужим токеном — 401', async () => {
    const forged = `obmen_session=${'A'.repeat(43)}`;

    const response = await http(api.app).get('/api/initiator/access-probe').set('Cookie', forged);

    expect(response.status).toBe(401);
  });

  it('оператор на маршрутах инициатора и инициатор на маршрутах оператора — 403 forbidden', async () => {
    const operatorAsInitiator = await http(api.app)
      .get('/api/initiator/access-probe')
      .set('Cookie', operator);
    const initiatorAsOperator = await http(api.app)
      .get('/api/operator/access-probe')
      .set('Cookie', initiator);

    for (const response of [operatorAsInitiator, initiatorAsOperator]) {
      expect(response.status).toBe(403);
      expect(response.body).toEqual({
        code: 'forbidden',
        message: 'Раздел недоступен для вашей роли',
      });
    }
  });

  it('изменяющий запрос не в JSON — 415 unsupported_media_type', async () => {
    const form = await http(api.app)
      .post('/api/initiator/access-probe')
      .set('Cookie', initiator)
      .type('form')
      .send('amount=100');
    const text = await http(api.app)
      .post('/api/auth/login')
      .set('Content-Type', 'text/plain')
      .send('{"login":"sokolova","password":"demo"}');
    const json = await http(api.app)
      .post('/api/initiator/access-probe')
      .set('Cookie', initiator)
      .send({ amount: 100 });

    for (const response of [form, text]) {
      expect(response.status).toBe(415);
      expect(response.body).toEqual({
        code: 'unsupported_media_type',
        message: 'Нужен запрос в формате JSON',
      });
    }
    expect(json.status).toBe(200);
    expect(json.body).toEqual({ group: 'initiator', body: { amount: 100 } });
  });

  it('маршрут без объявления доступа не открывается даже с сессией: 500 internal_error', async () => {
    const response = await http(api.app).get('/api/forgotten-probe').set('Cookie', initiator);

    expect(response.status).toBe(500);
    expect(response.body).toEqual({ code: 'internal_error', message: 'Внутренняя ошибка сервера' });
  });

  it('неизвестный маршрут API — 404 not_found в едином формате', async () => {
    const response = await http(api.app)
      .get('/api/initiator/no-such-route')
      .set('Cookie', initiator);

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ code: 'not_found', message: 'Не найдено' });
  });
});
