import type { TaskStatus, TimelineEntry, TimelineKind } from '@obmen/contracts';
import { describe, expect, it } from 'vitest';
import { initiatorTaskStations, operatorTaskStations } from './task-path';

const CREATED = '2026-12-20T09:00:00.000Z';
const RECEIPT = '2026-12-20T09:00:02.000Z';
const OUTCOME = '2026-12-20T09:05:00.000Z';

function entry(kind: TimelineKind, at: string): TimelineEntry {
  return { kind, at, text: ['…'] };
}

/** Карточка инициатора: статус и хронология новыми сверху, как их отдаёт API. */
function initiatorCard(status: TaskStatus, ...events: TimelineEntry[]) {
  const timeline = [...events, entry('task_created', CREATED)].sort((a, b) =>
    b.at.localeCompare(a.at),
  );
  return { status, createdAt: CREATED, timeline };
}

/** Станции пути коротко: подпись, состояние, исход и время. */
function stations(path: ReturnType<typeof initiatorTaskStations>) {
  return path.map(({ label, state, tone, at }) => ({ label, state, tone, at }));
}

describe('Путь задания в карточке инициатора', () => {
  it('«Передаётся»: доставка — текущая станция, исхода ещё нет', () => {
    expect(stations(initiatorTaskStations(initiatorCard('sending')))).toEqual([
      { label: 'Создано', state: 'passed', tone: null, at: CREATED },
      { label: 'Передаётся', state: 'current', tone: null, at: null },
      { label: 'Исход', state: 'ahead', tone: null, at: null },
    ]);
  });

  it('«Принято исполнителем»: квитанция пройдена, исход — текущая станция', () => {
    expect(
      stations(initiatorTaskStations(initiatorCard('accepted', entry('receipt', RECEIPT)))),
    ).toEqual([
      { label: 'Создано', state: 'passed', tone: null, at: CREATED },
      { label: 'Принято исполнителем', state: 'passed', tone: null, at: RECEIPT },
      { label: 'Исход', state: 'current', tone: null, at: null },
    ]);
  });

  it('«Выполнено»: все станции пройдены, исход зелёный со временем результата', () => {
    const card = initiatorCard('done', entry('receipt', RECEIPT), entry('result', OUTCOME));
    expect(stations(initiatorTaskStations(card))).toEqual([
      { label: 'Создано', state: 'passed', tone: null, at: CREATED },
      { label: 'Принято исполнителем', state: 'passed', tone: null, at: RECEIPT },
      { label: 'Выполнено', state: 'passed', tone: 'done', at: OUTCOME },
    ]);
  });

  it('результат пришёл раньше квитанции: исполнитель исполнил — значит, принял; времени приёма нет', () => {
    const path = initiatorTaskStations(initiatorCard('done', entry('result', OUTCOME)));
    expect(path[1]).toMatchObject({ label: 'Принято исполнителем', state: 'passed', at: null });
  });

  it('отказ без квитанции: исполнитель задание не принимал — станция пропущена, исход красный', () => {
    expect(
      stations(initiatorTaskStations(initiatorCard('rejected', entry('rejection', OUTCOME)))),
    ).toEqual([
      { label: 'Создано', state: 'passed', tone: null, at: CREATED },
      { label: 'Принято исполнителем', state: 'skipped', tone: null, at: null },
      { label: 'Отклонено', state: 'passed', tone: 'rejected', at: OUTCOME },
    ]);
  });

  it('отказ после квитанции: приём пройден', () => {
    const card = initiatorCard('rejected', entry('receipt', RECEIPT), entry('rejection', OUTCOME));
    expect(initiatorTaskStations(card)[1]).toMatchObject({ state: 'passed', at: RECEIPT });
  });

  it('«Закрыто без подтверждения» без квитанции: приём пропущен, исход — закрытие оператора', () => {
    expect(
      stations(initiatorTaskStations(initiatorCard('closed', entry('closed', OUTCOME)))),
    ).toEqual([
      { label: 'Создано', state: 'passed', tone: null, at: CREATED },
      { label: 'Принято исполнителем', state: 'skipped', tone: null, at: null },
      { label: 'Закрыто без подтверждения', state: 'passed', tone: 'closed', at: OUTCOME },
    ]);
  });

  // Путь — дорога к исходу: событие, пришедшее после исхода, станцию до него не закрашивает.
  // Поздняя квитанция видна в строке «Исполнитель» и в хронологии, а не на пути.
  it('квитанция пришла уже после закрытия: приём пропущен, без времени; исход — закрытие', () => {
    const late = '2026-12-20T09:06:00.000Z';
    const card = initiatorCard('closed', entry('closed', OUTCOME), entry('receipt', late));
    expect(stations(initiatorTaskStations(card)).slice(1)).toEqual([
      { label: 'Принято исполнителем', state: 'skipped', tone: null, at: null },
      { label: 'Закрыто без подтверждения', state: 'passed', tone: 'closed', at: OUTCOME },
    ]);
  });

  it('квитанция пришла после отказа: приём пропущен, исход — отказ', () => {
    const late = '2026-12-20T09:06:00.000Z';
    const card = initiatorCard('rejected', entry('rejection', OUTCOME), entry('receipt', late));
    expect(stations(initiatorTaskStations(card)).slice(1)).toEqual([
      { label: 'Принято исполнителем', state: 'skipped', tone: null, at: null },
      { label: 'Отклонено', state: 'passed', tone: 'rejected', at: OUTCOME },
    ]);
  });

  it('квитанция пришла после результата: приём пройден (исполнил — значит, принял), но без времени', () => {
    const late = '2026-12-20T09:06:00.000Z';
    const card = initiatorCard('done', entry('result', OUTCOME), entry('receipt', late));
    expect(stations(initiatorTaskStations(card)).slice(1)).toEqual([
      { label: 'Принято исполнителем', state: 'passed', tone: null, at: null },
      { label: 'Выполнено', state: 'passed', tone: 'done', at: OUTCOME },
    ]);
  });

  it('квитанция в тот же момент, что и закрытие: приём пройден', () => {
    const card = initiatorCard('closed', entry('receipt', OUTCOME), entry('closed', OUTCOME));
    expect(initiatorTaskStations(card)[1]).toMatchObject({ state: 'passed', at: OUTCOME });
  });

  it('выплата пришла после закрытия: исход — «Выполнено» со временем результата, а не закрытия', () => {
    const paid = '2026-12-20T09:07:00.000Z';
    const card = initiatorCard(
      'done',
      entry('receipt', RECEIPT),
      entry('closed', OUTCOME),
      entry('result', paid),
    );
    expect(initiatorTaskStations(card)[2]).toMatchObject({
      label: 'Выполнено',
      state: 'passed',
      tone: 'done',
      at: paid,
    });
  });

  it('доставку возобновили после закрытия: снова «Передаётся», закрытия на пути нет', () => {
    const resumed = '2026-12-20T09:06:00.000Z';
    const card = initiatorCard('sending', entry('closed', OUTCOME), entry('resumed', resumed));
    expect(stations(initiatorTaskStations(card)).slice(1)).toEqual([
      { label: 'Передаётся', state: 'current', tone: null, at: null },
      { label: 'Исход', state: 'ahead', tone: null, at: null },
    ]);
  });
});

describe('Путь задания в шапке карточки оператора', () => {
  it('станции — по квитанции и закрытию из карточки', () => {
    const path = operatorTaskStations({
      status: 'closed',
      createdAt: CREATED,
      receiptAt: RECEIPT,
      closure: { closedAt: OUTCOME },
      journal: [],
    });
    expect(stations(path)).toEqual([
      { label: 'Создано', state: 'passed', tone: null, at: CREATED },
      { label: 'Принято исполнителем', state: 'passed', tone: null, at: RECEIPT },
      { label: 'Закрыто без подтверждения', state: 'passed', tone: 'closed', at: OUTCOME },
    ]);
  });

  it('квитанция пришла уже после закрытия: приём пропущен, исход — закрытие', () => {
    const path = operatorTaskStations({
      status: 'closed',
      createdAt: CREATED,
      receiptAt: '2026-12-20T09:06:00.000Z',
      closure: { closedAt: OUTCOME },
      journal: [],
    });
    expect(stations(path).slice(1)).toEqual([
      { label: 'Принято исполнителем', state: 'skipped', tone: null, at: null },
      { label: 'Закрыто без подтверждения', state: 'passed', tone: 'closed', at: OUTCOME },
    ]);
  });

  it('отказ без квитанции: приём пропущен, время исхода — из применённых сведений журнала', () => {
    const path = operatorTaskStations({
      status: 'rejected',
      createdAt: CREATED,
      receiptAt: null,
      closure: null,
      journal: [
        { type: 'info', kind: 'rejection', verdict: 'duplicate', at: '2026-12-20T09:09:00.000Z' },
        { type: 'info', kind: 'rejection', verdict: 'applied', at: OUTCOME },
      ],
    });
    expect(stations(path).slice(1)).toEqual([
      { label: 'Принято исполнителем', state: 'skipped', tone: null, at: null },
      { label: 'Отклонено', state: 'passed', tone: 'rejected', at: OUTCOME },
    ]);
  });
});
