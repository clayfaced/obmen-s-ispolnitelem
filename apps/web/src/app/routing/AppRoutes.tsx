import { useQuery } from '@tanstack/react-query';
import { Navigate, Route, Routes } from 'react-router';
import { ActionJournalPage } from '@/pages/action-journal';
import { CompletionReportPage } from '@/pages/completion-report';
import { InitiatorTaskPage } from '@/pages/initiator-task';
import { LoginPage } from '@/pages/login';
import { MyTasksPage } from '@/pages/my-tasks';
import { NewTaskPage } from '@/pages/new-task';
import { OperatorQueuePage } from '@/pages/operator-queue';
import { OperatorTaskPage } from '@/pages/operator-task';
import { OperatorTasksPage } from '@/pages/operator-tasks';
import { ReconciliationPage } from '@/pages/reconciliation';
import { ReconciliationRunPage } from '@/pages/reconciliation-run';
import { UnparsedMessagesPage } from '@/pages/unparsed-messages';
import { sessionQuery } from '@/shared/auth';
import { homePathFor, routes } from '@/shared/config/routes';
import { RequireRole } from './RequireRole';

/**
 * Маршруты интерфейса (React Router, декларативный режим). Страницы роли — дочерние маршруты
 * её группы: группа проверяет сессию и роль и рисует навигацию роли.
 */
export function AppRoutes() {
  return (
    <Routes>
      <Route path={routes.login} element={<LoginPage />} />

      <Route path={routes.initiator.root} element={<RequireRole role="initiator" />}>
        <Route index element={<Navigate to={routes.initiator.tasks} replace />} />
        <Route path={routes.initiator.tasks} element={<MyTasksPage />} />
        <Route path={routes.initiator.newTask} element={<NewTaskPage />} />
        <Route path={routes.initiator.task} element={<InitiatorTaskPage />} />
        <Route path={routes.initiator.report} element={<CompletionReportPage />} />
        <Route path="*" element={<Navigate to={routes.initiator.tasks} replace />} />
      </Route>

      <Route path={routes.operator.root} element={<RequireRole role="operator" />}>
        <Route index element={<Navigate to={routes.operator.queue} replace />} />
        <Route path={routes.operator.queue} element={<OperatorQueuePage />} />
        <Route path={routes.operator.tasks} element={<OperatorTasksPage />} />
        <Route path={routes.operator.task} element={<OperatorTaskPage />} />
        <Route path={routes.operator.unparsedMessages} element={<UnparsedMessagesPage />} />
        <Route path={routes.operator.reconciliation} element={<ReconciliationPage />} />
        <Route path={routes.operator.reconciliationRun} element={<ReconciliationRunPage />} />
        <Route path={routes.operator.audit} element={<ActionJournalPage />} />
        <Route path="*" element={<Navigate to={routes.operator.queue} replace />} />
      </Route>

      <Route path="*" element={<HomeRedirect />} />
    </Routes>
  );
}

/** Корень и неизвестные адреса: на стартовую страницу своей роли или на вход. */
function HomeRedirect() {
  const session = useQuery(sessionQuery);
  if (session.isPending) return null;
  const user = session.data ?? null;
  return <Navigate to={user === null ? routes.login : homePathFor(user.role)} replace />;
}
