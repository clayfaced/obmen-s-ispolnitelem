import { useEffect, useState } from 'react';
import type { HealthResponse } from '@obmen/contracts';
import { fetchServerHealth } from '../api/fetch-server-health';

type ServerState = HealthResponse['status'] | 'checking';

const serverStateText: Record<ServerState, string> = {
  checking: 'Проверка сервера…',
  ok: 'Сервер готов',
  unavailable: 'Сервер недоступен',
};

/** Заглушка стартовой страницы: страницы ролей появляются вместе со входом. */
export function HomePage() {
  const [serverState, setServerState] = useState<ServerState>('checking');

  useEffect(() => {
    const controller = new AbortController();
    fetchServerHealth(controller.signal).then(setServerState, () => undefined);
    return () => controller.abort();
  }, []);

  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-2 p-6">
      <h1 className="text-2xl font-semibold">Обмен с исполнителем</h1>
      <p className="text-muted-foreground text-sm" role="status">
        {serverStateText[serverState]}
      </p>
    </main>
  );
}
