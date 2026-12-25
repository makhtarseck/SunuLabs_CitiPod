import { type AuthenticatedConfig, ADMIN_APP_ROLES } from '@citipod/shared';
import {
  ApiStatus,
  AppHeader,
  BackendProvider,
  Button,
  Card,
  ConnectionChip,
  Icon,
} from '@citipod/ui';
import { AccessCheck, RequireRole, useAuth } from '@citipod/ui/auth';
import { BrowserRouter, NavLink, Navigate, Route, Routes } from 'react-router';

function Home({ config }: { config: AuthenticatedConfig }) {
  return (
    <main className="cp-main">
      <h1>Back-office</h1>
      <Card title="État du service">
        <AccessCheck url={`${config.apiUrl}/v1/access/admin`} />
        <ApiStatus apiUrl={config.apiUrl} showDetails />
      </Card>
    </main>
  );
}

function Restricted() {
  return (
    <main className="cp-main">
      <h1>Administration de la plateforme</h1>
      <p>Espace réservé, à construire dans un prochain lot.</p>
    </main>
  );
}

export function App({ config }: { config: AuthenticatedConfig }) {
  const { username, roles, getToken, logout } = useAuth();
  return (
    <BrowserRouter>
      <RequireRole allowed={ADMIN_APP_ROLES}>
        <BackendProvider apiUrl={config.apiUrl} getToken={getToken}>
          <AppHeader subtitle="Back-office">
            <ConnectionChip />
            <strong>{username}</strong>
            <Button variant="secondary" icon="logout" onClick={logout}>
              Se déconnecter
            </Button>
          </AppHeader>
          <div className="cp-layout">
            <nav className="cp-nav" aria-label="Menu">
              <NavLink to="/" end>
                <Icon name="monitoring" /> Accueil
              </NavLink>
              {roles.includes('super_admin') && (
                <NavLink to="/plateforme">
                  <Icon name="settings" /> Plateforme
                </NavLink>
              )}
            </nav>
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
          </div>
        </BackendProvider>
      </RequireRole>
    </BrowserRouter>
  );
}
