import { type AuthenticatedConfig, OPERATOR_APP_ROLES } from '@citipod/shared';
import { ApiStatus, AppHeader, BackendProvider, Button, Card, ConnectionChip } from '@citipod/ui';
import { AccessCheck, RequireRole, useAuth } from '@citipod/ui/auth';
import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router';

function Home({ config }: { config: AuthenticatedConfig }) {
  const { roles } = useAuth();
  return (
    <main className="cp-main">
      <h1>Console opérateur</h1>
      <Card title="État du service">
        <AccessCheck url={`${config.apiUrl}/v1/access/operator`} />
        <ApiStatus apiUrl={config.apiUrl} showDetails />
      </Card>
      {roles.includes('supervisor') && <Link to="/supervision">Supervision des opérateurs</Link>}
    </main>
  );
}

function Restricted() {
  return (
    <main className="cp-main">
      <h1>Supervision des opérateurs</h1>
      <p>Espace réservé, à construire dans un prochain lot.</p>
      <Link to="/">Retour</Link>
    </main>
  );
}

export function App({ config }: { config: AuthenticatedConfig }) {
  const { username, getToken, logout } = useAuth();
  return (
    <BrowserRouter>
      <RequireRole allowed={OPERATOR_APP_ROLES}>
        <BackendProvider apiUrl={config.apiUrl} getToken={getToken}>
          <AppHeader subtitle="Console opérateur">
            <ConnectionChip />
            <strong>{username}</strong>
            <Button variant="secondary" icon="logout" onClick={logout}>
              Se déconnecter
            </Button>
          </AppHeader>
          <Routes>
            <Route path="/" element={<Home config={config} />} />
            <Route
              path="/supervision"
              element={
                <RequireRole allowed={['supervisor']}>
                  <Restricted />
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
