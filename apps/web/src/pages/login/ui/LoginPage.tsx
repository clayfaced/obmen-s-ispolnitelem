import { zodResolver } from '@hookform/resolvers/zod';
import { loginRequestSchema, type Role } from '@obmen/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LogInIcon } from 'lucide-react';
import { useId, useRef } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { type Location, Navigate, useLocation, useNavigate } from 'react-router';
import { sessionQuery, startSession } from '@/shared/auth';
import { homePathFor } from '@/shared/config/routes';
import { ApiErrorAlert } from '@/shared/ui/api-error-alert';
import { Button } from '@/shared/ui/button';
import { Field, FieldError, FieldGroup, FieldLabel } from '@/shared/ui/field';
import { Input } from '@/shared/ui/input';
import { Spinner } from '@/shared/ui/spinner';
import { demoAccountsQuery, login } from '../api/login';
import { DemoAccounts } from './DemoAccounts';

/**
 * Страница входа — в том же мире, что и страницы ролей (DESIGN.md): тёмно-синяя полоса шапки
 * с названием продукта, ниже на голубовато-сером поле — белый лист формы. Кто уже вошёл, сразу
 * уходит на свою стартовую страницу.
 */
export function LoginPage() {
  const session = useQuery(sessionQuery);
  const location = useLocation();
  const headingId = useId();

  if (session.data) {
    return <Navigate to={afterLoginPath(location, session.data.role)} replace />;
  }
  return (
    <div className="flex min-h-svh flex-col">
      {/* Шапка без разделов: до входа их нет. Поля — как у шапки приложения. */}
      <header className="bg-shell text-shell-foreground">
        <div className="mx-auto flex h-14 w-full max-w-screen-2xl items-center px-4 font-semibold sm:px-6">
          Обмен с исполнителем
        </div>
      </header>
      <main className="flex flex-1 items-start justify-center px-4 py-10 sm:py-16">
        <section
          aria-labelledby={headingId}
          className="flex w-full max-w-sm flex-col gap-5 rounded-lg border bg-card p-6"
        >
          <h1 id={headingId} className="type-page-title font-semibold">
            Вход
          </h1>
          <LoginForm />
        </section>
      </main>
    </div>
  );
}

function LoginForm() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const submitRef = useRef<HTMLButtonElement>(null);
  const demo = useQuery(demoAccountsQuery).data;

  const form = useForm({
    resolver: zodResolver(loginRequestSchema),
    defaultValues: { login: '', password: '' },
  });
  const signIn = useMutation({
    mutationFn: login,
    onSuccess: (user) => {
      startSession(queryClient, user);
      void navigate(afterLoginPath(location, user.role), { replace: true });
    },
  });

  return (
    <form
      onSubmit={(event) => void form.handleSubmit((values) => signIn.mutate(values))(event)}
      noValidate
    >
      <FieldGroup>
        <Controller
          name="login"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="login">Логин</FieldLabel>
              <Input
                {...field}
                id="login"
                autoComplete="username"
                autoFocus
                aria-invalid={fieldState.invalid}
              />
              <FieldError errors={[fieldState.error]} />
            </Field>
          )}
        />
        <Controller
          name="password"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="password">Пароль</FieldLabel>
              <Input
                {...field}
                id="password"
                type="password"
                autoComplete="current-password"
                aria-invalid={fieldState.invalid}
              />
              <FieldError errors={[fieldState.error]} />
            </Field>
          )}
        />
        {signIn.isError && <ApiErrorAlert error={signIn.error} />}
        <Button type="submit" ref={submitRef} disabled={signIn.isPending}>
          {signIn.isPending ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <LogInIcon data-icon="inline-start" />
          )}
          Войти
        </Button>
        {demo && (
          <DemoAccounts
            accounts={demo.accounts}
            onPick={(account) => {
              form.reset({ login: account.login, password: demo.password });
              signIn.reset();
              submitRef.current?.focus();
            }}
          />
        )}
      </FieldGroup>
    </form>
  );
}

/**
 * Куда после входа: на страницу, с которой отправили на вход, если она этой роли,
 * иначе — на стартовую страницу роли.
 */
function afterLoginPath(location: Location, role: Role): string {
  const from = (location.state as { from?: Location } | null)?.from;
  return from?.pathname.startsWith(`/${role}/`)
    ? `${from.pathname}${from.search}${from.hash}`
    : homePathFor(role);
}
