/**
 * Демо-учётные записи (`apps/api/src/auth/demo-accounts.ts`): три инициатора и два оператора.
 * В интерфейсе вход — кнопкой с именем в списке «Демо-доступ», через API — логином и паролем.
 */
export interface DemoAccount {
  login: string;
  name: string;
}

/** Пароль всех демо-учётных записей. */
export const DEMO_PASSWORD = 'demo';

export const sokolova: DemoAccount = { login: 'sokolova', name: 'Анна Соколова' };
export const lebedev: DemoAccount = { login: 'lebedev', name: 'Игорь Лебедев' };
export const kovaleva: DemoAccount = { login: 'kovaleva', name: 'Марина Ковалёва' };
export const mironov: DemoAccount = { login: 'mironov', name: 'Олег Миронов' };
export const belova: DemoAccount = { login: 'belova', name: 'Татьяна Белова' };
