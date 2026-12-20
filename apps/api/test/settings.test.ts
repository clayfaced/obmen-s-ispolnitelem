import { describe, expect, it } from 'vitest';
import { loadSettings, SettingsError } from '../src/settings/settings.js';

const required = {
  DATABASE_URL: 'postgres://obmen:obmen@localhost:5432/obmen',
  EXECUTOR_TOKEN: 'test-executor-token',
};

describe('Настройки', () => {
  it('профиль «демо» берёт пороги из таблицы спецификации', () => {
    const settings = loadSettings({ ...required, APP_PROFILE: 'demo' });

    expect(settings.profile).toBe('demo');
    expect(settings.thresholds).toEqual({
      retryPauseMinSeconds: 2,
      retryPauseMaxSeconds: 30,
      slowDeliveryAfterSeconds: 60,
      firstStatusQueryAfterSeconds: 30,
      noResultAfterSeconds: 120,
      statusQueryIntervalMaxSeconds: 300,
      attemptTtlSeconds: 180,
      attemptTtlMarginSeconds: 60,
    });
  });

  it('профиль «рабочий» берёт пороги из таблицы спецификации', () => {
    const settings = loadSettings({ ...required, APP_PROFILE: 'production' });

    expect(settings.profile).toBe('production');
    expect(settings.thresholds).toEqual({
      retryPauseMinSeconds: 60,
      retryPauseMaxSeconds: 960,
      slowDeliveryAfterSeconds: 900,
      firstStatusQueryAfterSeconds: 600,
      noResultAfterSeconds: 1800,
      statusQueryIntervalMaxSeconds: 3600,
      attemptTtlSeconds: 86400,
      attemptTtlMarginSeconds: 3600,
    });
  });

  it('фоновый процесс по умолчанию работает со значениями ADR-0020', () => {
    const settings = loadSettings({ ...required, APP_PROFILE: 'demo' });

    expect(settings.worker).toEqual({
      pollIntervalMs: 1000,
      batchSize: 10,
      concurrency: 10,
      leaseSeconds: 30,
      heartbeatFile: null,
    });
    expect(settings.executor.timeoutMs).toBe(10_000);
  });

  it('сессия по умолчанию истекает после 8 часов без обращений', () => {
    const settings = loadSettings({ ...required, APP_PROFILE: 'production' });

    expect(settings.session.idleTimeoutSeconds).toBe(8 * 60 * 60);
  });

  it('каждое значение переопределяется своей переменной окружения', () => {
    const settings = loadSettings({
      ...required,
      APP_PROFILE: 'demo',
      PORT: '9090',
      LOG_LEVEL: 'debug',
      EXECUTOR_URL: 'http://executor.test:7000',
      EXECUTOR_TIMEOUT_MS: '2500',
      RETRY_PAUSE_MIN_SECONDS: '1',
      RETRY_PAUSE_MAX_SECONDS: '4',
      SLOW_DELIVERY_AFTER_SECONDS: '5',
      FIRST_STATUS_QUERY_AFTER_SECONDS: '6',
      NO_RESULT_AFTER_SECONDS: '7',
      STATUS_QUERY_INTERVAL_MAX_SECONDS: '8',
      ATTEMPT_TTL_SECONDS: '9',
      ATTEMPT_TTL_MARGIN_SECONDS: '3',
      WORKER_POLL_INTERVAL_MS: '200',
      WORKER_BATCH_SIZE: '20',
      WORKER_CONCURRENCY: '5',
      LEASE_SECONDS: '15',
      WEB_DIST_DIR: '/srv/web',
      SESSION_IDLE_TIMEOUT_SECONDS: '600',
    });

    expect(settings).toMatchObject({
      port: 9090,
      logLevel: 'debug',
      webDistDir: '/srv/web',
      executor: { url: 'http://executor.test:7000', timeoutMs: 2500 },
      thresholds: {
        retryPauseMinSeconds: 1,
        retryPauseMaxSeconds: 4,
        slowDeliveryAfterSeconds: 5,
        firstStatusQueryAfterSeconds: 6,
        noResultAfterSeconds: 7,
        statusQueryIntervalMaxSeconds: 8,
        attemptTtlSeconds: 9,
        attemptTtlMarginSeconds: 3,
      },
      worker: { pollIntervalMs: 200, batchSize: 20, concurrency: 5, leaseSeconds: 15 },
      session: { idleTimeoutSeconds: 600 },
    });
  });

  it('неверные значения не принимаются, и ошибка называет каждую неверную переменную', () => {
    const load = () =>
      loadSettings({
        ...required,
        APP_PROFILE: 'staging',
        RETRY_PAUSE_MIN_SECONDS: 'две',
        PORT: '70000',
      });

    expect(load).toThrow(SettingsError);
    expect(load).toThrow(/APP_PROFILE/);
    expect(load).toThrow(/RETRY_PAUSE_MIN_SECONDS/);
    expect(load).toThrow(/PORT/);
  });

  it('без обязательных значений не принимаются', () => {
    expect(() => loadSettings({ APP_PROFILE: 'demo' })).toThrow(
      /DATABASE_URL[\s\S]*EXECUTOR_TOKEN/,
    );
  });

  it('минимальная пауза автоповторов не может быть больше потолка', () => {
    expect(() =>
      loadSettings({
        ...required,
        APP_PROFILE: 'demo',
        RETRY_PAUSE_MIN_SECONDS: '60',
        RETRY_PAUSE_MAX_SECONDS: '30',
      }),
    ).toThrow(/RETRY_PAUSE_MIN_SECONDS/);
  });
});
