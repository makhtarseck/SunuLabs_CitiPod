import { type AuthenticatedConfig, OPERATOR_APP_ROLES } from '@citipod/shared';
import { ApiStatus, AppHeader, Button } from '@citipod/ui';
import { AccessCheck, RequireRole, useAuth } from '@citipod/ui/auth';
import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router';

function Home({ config }: { config: AuthenticatedConfig }) {
  const { username, roles } = useAuth();
  return (
    <main className="cp-main">
      <h1>Console opérateur</h1>
      <p>
        Connecté : <strong>{username}</strong> ({roles.join(', ')})
      </p>
      <AccessCheck url={`${config.apiUrl}/v1/access/operator`} />
      <ApiStatus apiUrl={config.apiUrl} showDetails />
      {roles.includes('supervisor') && (
        <p>
          <Link to="/supervision">Supervision des opérateurs</Link>
        </p>
      )}
    </main>
  );
}

function Restricted() {
  return (
    <main className="cp-main">
      <h1>Supervision des opérateurs</h1>
      <p>Espace réservé, à construire dans un prochain sprint.</p>
      <Link to="/">Retour</Link>
    </main>
  );
}

export function App({ config }: { config: AuthenticatedConfig }) {
  const { logout } = useAuth();
  return (
    <BrowserRouter>
      <AppHeader subtitle="Console opérateur">
        <Button variant="secondary" onClick={logout}>
          Se déconnecter
        </Button>
      </AppHeader>
      <RequireRole allowed={OPERATOR_APP_ROLES}>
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
      </RequireRole>
    </BrowserRouter>
  );
}
