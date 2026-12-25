import { type AuthenticatedConfig, OPERATOR_APP_ROLES } from '@citipod/shared';
import { AppHeader, BackendProvider, Button, ConnectionChip } from '@citipod/ui';
import { RequireRole, useAuth } from '@citipod/ui/auth';
import { BrowserRouter, Navigate, NavLink, Route, Routes } from 'react-router';
import { Console } from './console.js';
import { QueueTable, WaitingList } from './queues.js';

function Supervision() {
  return (
    <main className="cp-main">
      <h1>Supervision des files</h1>
      <QueueTable />
      <WaitingList />
    </main>
  );
}

export function App({ config }: { config: AuthenticatedConfig }) {
  const { username, roles, getToken, logout } = useAuth();
  const operator = roles.includes('operator');
  const supervisor = roles.includes('supervisor');
  return (
    <BrowserRouter>
      <RequireRole allowed={OPERATOR_APP_ROLES}>
        <BackendProvider apiUrl={config.apiUrl} getToken={getToken}>
          <AppHeader subtitle="Console opérateur">
            {operator && supervisor && (
              <nav className="header-nav" aria-label="Menu">
                <NavLink to="/" end>
                  Mon poste
                </NavLink>
                <NavLink to="/supervision">Supervision</NavLink>
              </nav>
            )}
            <ConnectionChip />
            <strong>{username}</strong>
            <Button variant="secondary" icon="logout" onClick={logout}>
              Se déconnecter
            </Button>
          </AppHeader>
          <Routes>
            <Route
              path="/"
              element={operator ? <Console /> : <Navigate to="/supervision" replace />}
            />
            <Route
              path="/supervision"
              element={
                <RequireRole allowed={['supervisor']}>
                  <Supervision />
                </RequireRole>
              }
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BackendProvider>
      </RequireRole>
    </BrowserRouter>
  );
}
