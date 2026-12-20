/**
 * Двенадцать сценариев логического прототипа (ADR-0016, ADR-0022, уровень 1).
 * Шаги повторяют прототип; ожидания — из его пояснений «на что смотреть».
 * Пороги — в минутах, как в прототипе (fixtures.ts).
 */
import { describe, expect, it } from 'vitest';
import { at, hhmm } from './fixtures.js';
import { World } from './world.js';

const times = (dates: Date[]) => dates.map(hhmm);

describe('сценарии логического прототипа', () => {
  it('1. Обычный путь: зелёное «Выполнено» только с результатом', () => {
    const w = new World();
    w.create();
    expect(w.status('T1')).toBe('accepted');
    expect(w.initiator('T1').text).toBe('Исполнитель принял задание. Ждём результат.');
    // Квитанция-сообщение вслед за ответом на попытку — повтор, ничего не меняет.
    expect(w.verdicts('T1')).toEqual([
      ['attempt', 'receipt', 'applied'],
      ['message', 'receipt', 'duplicate'],
    ]);

    w.tick(5);
    w.execute('T1');
    expect(w.status('T1')).toBe('done');
    expect(w.initiator('T1').text).toBe(
      'Выплата произведена: платёжный документ ПП-0001, исполнено в 12:05.',
    );
    expect(w.task('T1').history).toEqual([
      'Задание создано',
      'Исполнитель принял задание',
      'Выплата произведена: платёжный документ ПП-0001, исполнено в 12:05',
    ]);
    expect(w.executions('T1')).toBe(1);
  });

  it('2. Ответ потерян после исполнения: повтор с тем же ключом не исполняет второй раз', () => {
    const w = new World();
    w.set('autoExecute', true);
    w.set('response', 'lose');
    w.set('outgoing', 'hold');
    w.create();
    expect(w.status('T1')).toBe('sending');
    expect(w.executions('T1')).toBe(1);

    w.set('response', 'normal');
    w.tick(1);
    expect(w.status('T1')).toBe('done');
    expect(w.task('T1').attempts.map((a) => a.outcome)).toEqual(['temporary_failure', 'receipt']);

    // Задержанные сообщения приходят позже и не по порядку. Статус не откатывается.
    w.deliverHeld('T1', 'result');
    w.deliverHeld('T1', 'receipt');
    expect(w.verdicts('T1').slice(-2)).toEqual([
      ['message', 'result', 'duplicate'],
      ['message', 'receipt', 'stale'],
    ]);
    expect(w.status('T1')).toBe('done');
    expect(w.executions('T1')).toBe(1);
  });

  it('3. Исполнитель недоступен: пауза растёт, после порога — «Долго не доставляется»', () => {
    const w = new World();
    w.set('available', false);
    w.create();
    w.tick(5);
    expect(w.initiator('T1').text).toBe('Исполнитель недоступен с 12:00, повторяем автоматически.');
    expect(w.reasons('T1')).toEqual([]);

    w.tick(15);
    expect(times(w.task('T1').attempts.map((a) => a.at))).toEqual([
      '12:00',
      '12:01',
      '12:03',
      '12:07',
      '12:15',
    ]);
    expect(w.task('T1').rules.nextActionAt).toEqual(at(31));
    expect(w.reasons('T1')).toEqual(['slow_delivery']);
    expect(w.initiator('T1').text).toBe(
      'Исполнитель недоступен с 12:00, повторяем автоматически. Оператор в курсе.',
    );

    // «Повторить сейчас» не ждёт паузы до 12:31, задание само уходит из очереди.
    w.set('available', true);
    expect(w.operator('T1', { kind: 'retry_now' }, w.task('T1').version)).toEqual({ ok: true });
    expect(w.task('T1').attempts.at(-1)).toMatchObject({ at: at(20), trigger: 'retry_now' });
    expect(w.status('T1')).toBe('accepted');
    expect(w.reasons('T1')).toEqual([]);
  });

  it('4. Ошибка формата: автоповторы остановлены до ручного повтора', () => {
    const w = new World();
    w.set('response', 'format');
    w.create();
    expect(w.tech('T1')).toBe('stopped_format_error');
    expect(w.reasons('T1')).toEqual(['format_error']);
    expect(w.initiator('T1').text).toBe('Задержка, оператор разбирается.');

    w.tick(30);
    expect(w.task('T1').attempts).toHaveLength(1);

    w.set('response', 'normal');
    expect(w.operator('T1', { kind: 'retry_now' }, w.task('T1').version)).toEqual({ ok: true });
    expect(w.task('T1').attempts.map((a) => a.trigger)).toEqual(['system', 'retry_now']);
    expect(w.status('T1')).toBe('accepted');
    expect(w.reasons('T1')).toEqual([]);
  });

  it('5. Противоречивые сведения: первый итог сохраняется, снимает только «Отметить разобранным»', () => {
    const w = new World();
    w.create();
    w.execute('T1');
    w.reverse('T1');
    expect(w.verdicts('T1').at(-1)).toEqual(['message', 'rejection', 'contradiction']);
    expect(w.status('T1')).toBe('done');
    expect(w.reasons('T1')).toEqual(['contradiction']);

    expect(
      w.operator('T1', { kind: 'consider_done', reason: 'Пробую закрыть' }, w.task('T1').version),
    ).toEqual({ ok: false, reason: 'Задание уже выполнено: результат получен от исполнителя.' });

    const seen = w.task('T1').version;
    expect(w.operator('T1', { kind: 'resolve' }, seen)).toEqual({ ok: true });
    expect(w.reasons('T1')).toEqual([]);
    expect(w.status('T1')).toBe('done');
    expect(w.task('T1').version).toBe(seen + 1);
  });

  it('6. «Считать выполненным», а выплата прошла позже: факт важнее закрытия', () => {
    const w = new World();
    w.set('response', 'lose');
    w.set('outgoing', 'lose');
    w.create();
    w.set('available', false);
    w.tick(20);

    const seen = w.task('T1').version;
    expect(
      w.operator(
        'T1',
        { kind: 'consider_done', reason: 'Исполнитель недоступен больше 20 минут' },
        seen,
      ),
    ).toEqual({ ok: true });
    expect(w.status('T1')).toBe('closed');
    const closedView = w.initiator('T1');
    expect(closedView.facts).toEqual([
      { term: 'Время закрытия', dateTime: at(20) },
      { term: 'Причина закрытия', text: 'Исполнитель недоступен больше 20 минут' },
    ]);
    expect(closedView.statusHint).toBe(
      'Исполнитель не подтвердил исполнение. Если результат придёт позже, статус сменится на «Выполнено».',
    );
    expect(closedView.warning?.text).toMatch(/^Не создавайте такое же задание повторно/);
    expect(closedView.warning?.facts).toEqual([{ term: 'Кто закрыл', text: 'Олег Миронов' }]);
    const attemptsBeforeClose = w.task('T1').attempts.length;

    w.set('available', true);
    w.set('response', 'normal');
    w.execute('T1');
    expect(w.status('T1')).toBe('closed');

    // Через 10 минут после закрытия система сама запрашивает состояние — без сверки.
    w.tick(10);
    expect(w.task('T1').attempts).toHaveLength(attemptsBeforeClose);
    expect(w.task('T1').queries).toEqual([{ at: at(30), by: 'system', outcome: 'info_received' }]);
    expect(w.status('T1')).toBe('done');
    expect(w.reasons('T1')).toEqual(['after_close']);
    expect(w.task('T1').records[0]!.description).toMatch(/выплата прошла дважды/);
    expect(w.initiator('T1').text).toMatch(
      /Раньше оператор закрывал задание без подтверждения, результат пришёл позже\.$/,
    );
    expect(w.executions('T1')).toBe(1);

    expect(w.operator('T1', { kind: 'resolve' }, w.task('T1').version)).toEqual({ ok: true });
    expect(w.reasons('T1')).toEqual([]);
  });

  it('7. Ошибочное закрытие и «Возобновить доставку»', () => {
    const w = new World();
    w.set('available', false);
    w.create();
    w.tick(5);
    w.operator(
      'T1',
      { kind: 'consider_done', reason: 'Исполнитель лежит, снимаю с контроля' },
      w.task('T1').version,
    );
    expect(w.status('T1')).toBe('closed');

    // У инициатора нет кнопки создать такое же задание: это защита от двойной выплаты.
    expect(w.createCorrected('T1')).toBeNull();
    expect(w.initiator('T1').actionRequired).toBe(false);

    // Последняя попытка в 12:03 действовала до 12:06, с запасом — до 12:07. В 12:15 ответ
    // «такой операции нет» окончательный, запросы прекращаются.
    w.set('available', true);
    w.tick(10);
    expect(w.task('T1').queries).toEqual([
      { at: at(15), by: 'system', outcome: 'not_found_final' },
    ]);
    w.tick(30);
    expect(w.task('T1').queries).toHaveLength(1);
    expect(w.task('T1').attempts).toHaveLength(3);

    expect(w.operator('T1', { kind: 'resume' }, w.task('T1').version)).toEqual({ ok: true });
    expect(w.task('T1').attempts.at(-1)).toMatchObject({
      at: at(45),
      trigger: 'resume',
      outcome: 'receipt',
    });
    expect(w.status('T1')).toBe('accepted');
    expect(w.task('T1').key).toBe('op-1');
  });

  it('8. Отказ и исправленное задание', () => {
    const w = new World();
    w.create('blocked');
    expect(w.status('T1')).toBe('rejected');
    expect(w.initiator('T1')).toMatchObject({
      actionRequired: true,
      actionLine: 'Ваше действие: требуется',
      text: 'Исполнитель отказал: получатель заблокирован. Создайте исправленное задание.',
    });

    const version = w.task('T1').version;
    expect(w.operator('T1', { kind: 'retry_now' }, version)).toEqual({
      ok: false,
      reason:
        'Отклонённое задание повторно не отправляется: исправить его может только инициатор, создав исправленное задание.',
    });
    expect(w.operator('T1', { kind: 'consider_done', reason: 'Пробую закрыть' }, version)).toEqual({
      ok: false,
      reason: 'Исполнитель отказал, дальше решает инициатор. Снимать с контроля нечего.',
    });

    const corrected = w.createCorrected('T1')!;
    expect(corrected.number).toBe(1025);
    expect(corrected.key).not.toBe(w.task('T1').key);
    expect(w.status(corrected.id)).toBe('accepted');
    expect(w.initiator('T1')).toMatchObject({
      actionRequired: false,
      text: 'Исполнитель отказал: получатель заблокирован. Заменено исправленным заданием № 1025.',
    });
  });

  it('9. Неразборчивый результат и запрос состояния', () => {
    const w = new World();
    w.set('outgoing', 'corrupt');
    w.create();
    w.execute('T1');
    // Сообщения сохранены среди неразобранных, задание не изменилось.
    expect(w.unparsed).toHaveLength(2);
    expect(w.status('T1')).toBe('accepted');

    // Через 10 минут после квитанции система сама запрашивает состояние и получает результат.
    w.tick(10);
    expect(w.task('T1').queries).toEqual([{ at: at(10), by: 'system', outcome: 'info_received' }]);
    expect(w.status('T1')).toBe('done');
    expect(w.task('T1').rules.infoSource).toBe('status_query');
  });

  it('10. Нет результата и сверка: сверка применяет результат, задание уходит из очереди само', () => {
    const w = new World();
    w.set('outgoing', 'lose');
    w.create();
    w.execute('T1');
    w.set('available', false);
    w.tick(35);
    expect(w.status('T1')).toBe('accepted');
    expect(w.reasons('T1')).toEqual(['no_result']);
    expect(w.initiator('T1').text).toBe(
      'Исполнитель принял задание, но результата долго нет. Задержка, оператор разбирается.',
    );
    // Запросы состояния без ответа замедляются, но не прекращаются.
    expect(times(w.task('T1').queries.map((q) => q.at))).toEqual(['12:10', '12:30']);

    // Категории расхождений сверки (в том числе «операция, которой нет у нас») — модуль сверки.
    w.set('available', true);
    w.reconcile();
    expect(w.verdicts('T1').at(-1)).toEqual(['reconciliation', 'result', 'applied']);
    expect(w.status('T1')).toBe('done');
    expect(w.task('T1').rules.infoSource).toBe('reconciliation');
    expect(w.reasons('T1')).toEqual([]);
  });

  it('11. Два оператора одновременно: версия меняется только вместе с состоянием', () => {
    const w = new World();
    w.set('available', false);
    w.create();
    w.tick(20);

    // Оператор Б открыл «Считать выполненным» и пишет причину.
    const seenByB = w.task('T1').version;
    const attemptsBefore = w.task('T1').attempts.length;
    w.tick(15);
    expect(w.task('T1').attempts.length).toBeGreaterThan(attemptsBefore);
    expect(w.task('T1').version).toBe(seenByB);

    // Оператор А добивается доставки: задание изменилось.
    w.set('available', true);
    expect(w.operator('T1', { kind: 'retry_now' }, w.task('T1').version)).toEqual({ ok: true });
    expect(w.status('T1')).toBe('accepted');
    expect(w.task('T1').version).toBeGreaterThan(seenByB);

    expect(
      w.operator(
        'T1',
        { kind: 'consider_done', reason: 'Исполнитель недоступен больше 20 минут' },
        seenByB,
      ),
    ).toEqual({ ok: false, reason: 'task_changed' });
    expect(w.status('T1')).toBe('accepted');
  });

  it('12. Исполнитель без защиты от повторов: двойное исполнение видно только в его счётчике', () => {
    const w = new World();
    w.set('defect', true);
    w.set('autoExecute', true);
    w.set('response', 'lose');
    w.set('outgoing', 'lose');
    w.create();
    w.set('response', 'normal');
    w.set('outgoing', 'deliver');
    w.tick(1);

    // Приложение видит один результат, исполнитель исполнил операцию дважды.
    expect(w.status('T1')).toBe('done');
    expect(w.task('T1').rules.paymentDocument).toBe('ПП-0002');
    expect(w.executions('T1')).toBe(2);

    // Сверка не меняет итог приложения; «исполнено больше одного раза» — расхождение модуля сверки.
    const version = w.task('T1').version;
    w.reconcile();
    expect(w.verdicts('T1').at(-1)).toEqual(['reconciliation', 'result', 'duplicate']);
    expect(w.task('T1').version).toBe(version);
  });
});
