import { z } from 'zod';

/** У пользователя ровно одна роль (ADR-0002). */
export const ROLES = ['initiator', 'operator'] as const;
export const roleSchema = z.enum(ROLES);
export type Role = z.infer<typeof roleSchema>;

/** Пользователь текущей сессии: ответ `POST /api/auth/login` и `GET /api/auth/me`. */
export const sessionUserSchema = z.object({
  id: z.number().int(),
  login: z.string(),
  displayName: z.string(),
  role: roleSchema,
});
export type SessionUser = z.infer<typeof sessionUserSchema>;

/** Тело `POST /api/auth/login`. */
export const loginRequestSchema = z.object({
  login: z.string().trim().min(1, 'Введите логин').max(100, 'Логин не длиннее 100 символов'),
  password: z.string().min(1, 'Введите пароль').max(200, 'Пароль не длиннее 200 символов'),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

/** Ответ `GET /api/auth/demo-accounts`: есть только в демо-профиле. Пароль у всех один. */
export const demoAccountsResponseSchema = z.object({
  password: z.string(),
  accounts: z.array(sessionUserSchema.omit({ id: true })),
});
export type DemoAccountsResponse = z.infer<typeof demoAccountsResponseSchema>;
