import { zodResolver } from '@hookform/resolvers/zod';
import { loginRequestSchema, type Role } from '@obmen/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LogInIcon } from 'lucide-react';
import { useRef } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { type Location, Navigate, useLocation, useNavigate } from 'react-router';
import { sessionQuery, startSession } from '@/shared/auth';
import { homePathFor } from '@/shared/config/routes';
import { ApiErrorAlert } from '@/shared/ui/api-error-alert';
import { Button } from '@/shared/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/shared/ui/card';
import { Field, FieldError, FieldGroup, FieldLabel } from '@/shared/ui/field';
import { Input } from '@/shared/ui/input';
import { Spinner } from '@/shared/ui/spinner';
import { demoAccountsQuery, login } from '../api/login';
import { DemoAccounts } from './DemoAccounts';

/** Страница входа. Кто уже вошёл, сразу уходит на свою стартовую страницу. */
export function LoginPage() {
  const session = useQuery(sessionQuery);
  const location = useLocation();

  if (session.data) {
    return <Navigate to={afterLoginPath(location, session.data.role)} replace />;
  }
  return (
    <main className="flex min-h-svh items-center justify-center bg-muted/40 p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle className="text-lg">Вход</CardTitle>
          <CardDescription>Обмен с исполнителем</CardDescription>
        </CardHeader>
        <CardContent>
          <LoginForm />
        </CardContent>
      </Card>
    </main>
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
