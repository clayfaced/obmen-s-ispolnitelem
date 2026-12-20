import { z } from 'zod';

/**
 * Коды ошибок API приложения. Код — для программы, `message` — для человека, по-русски.
 * Код ошибки и статус HTTP у каждого — в комментарии к коду.
 */
export const API_ERROR_CODES = [
  /** 400: запрос не прошёл схему или тело — не JSON. */
  'validation_error',
  /** 401: нет сессии или она истекла. */
  'unauthorized',
  /** 401: неверный логин или пароль при входе. */
  'invalid_credentials',
  /** 403: маршрут другой роли. */
  'forbidden',
  /** 404: объекта или маршрута нет. */
  'not_found',
  /** 409: версия карточки устарела. */
  'task_changed',
  /** 409: есть похожее задание за 10 минут. */
  'similar_task_exists',
  /** 409: ключ отправки уже использован с другим содержанием. */
  'submission_key_reused',
  /** 415: изменяющий запрос не в JSON. */
  'unsupported_media_type',
  /** 422: действие недопустимо в текущем состоянии. */
  'action_unavailable',
  /** 500: непредвиденная ошибка сервера. */
  'internal_error',
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

/** Единый формат ошибки API: `{ code, message, details? }`. */
export const apiErrorSchema = z.object({
  code: z.enum(API_ERROR_CODES),
  message: z.string(),
  details: z.unknown().optional(),
});

export type ApiErrorBody = z.infer<typeof apiErrorSchema>;

/** Подробности `validation_error`: что именно не прошло схему. */
export const validationErrorDetailsSchema = z.object({
  issues: z.array(
    z.object({
      path: z.array(z.union([z.string(), z.number()])),
      message: z.string(),
    }),
  ),
});

export type ValidationErrorDetails = z.infer<typeof validationErrorDetailsSchema>;
