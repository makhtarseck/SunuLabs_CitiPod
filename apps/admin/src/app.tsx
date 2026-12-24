import { type AuthenticatedConfig, ADMIN_APP_ROLES } from '@citipod/shared';
import { ApiStatus, AppHeader, Button } from '@citipod/ui';
import { AccessCheck, RequireRole, useAuth } from '@citipod/ui/auth';
import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router';

function Home({ config }: { config: AuthenticatedConfig }) {
  const { username, roles } = useAuth();
  return (
    <main className="cp-main">
      <h1>Back-office</h1>
      <p>
        Connecté : <strong>{username}</strong> ({roles.join(', ')})
      </p>
      <AccessCheck url={`${config.apiUrl}/v1/access/admin`} />
      <ApiStatus apiUrl={config.apiUrl} showDetails />
      {roles.includes('super_admin') && (
        <p>
          <Link to="/plateforme">Administration de la plateforme</Link>
        </p>
      )}
    </main>
  );
}

function Restricted() {
  return (
    <main className="cp-main">
      <h1>Administration de la plateforme</h1>
      <p>Espace réservé, à construire dans un prochain sprint.</p>
      <Link to="/">Retour</Link>
    </main>
  );
}

export function App({ config }: { config: AuthenticatedConfig }) {
  const { logout } = useAuth();
  return (
    <BrowserRouter>
      <AppHeader subtitle="Back-office">
        <Button variant="secondary" onClick={logout}>
          Se déconnecter
        </Button>
      </AppHeader>
      <RequireRole allowed={ADMIN_APP_ROLES}>
        <Routes>
          <Route path="/" element={<Home config={config} />} />
          <Route
            path="/plateforme"
            element={
              <RequireRole allowed={['super_admin']}>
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
