import { ADMIN_APP_ROLES, type AuthenticatedConfig, CASE_ROLES, hasAnyRole } from '@citipod/shared';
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
import { BrowserRouter, Navigate, NavLink, Route, Routes } from 'react-router';
import { Cases } from './cases.js';

function ServiceStatus({ config }: { config: AuthenticatedConfig }) {
  return (
    <main className="cp-main">
      <h1>État du service</h1>
      <Card>
        <AccessCheck url={`${config.apiUrl}/v1/access/admin`} />
        <ApiStatus apiUrl={config.apiUrl} showDetails />
      </Card>
    </main>
  );
}

export function App({ config }: { config: AuthenticatedConfig }) {
  const { username, roles, getToken, logout } = useAuth();
  const handlesCases = hasAnyRole(roles, CASE_ROLES);
  const cases = (
    <RequireRole allowed={CASE_ROLES}>
      <Cases />
    </RequireRole>
  );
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
              {handlesCases && (
                <NavLink to="/dossiers">
                  <Icon name="folder_managed" /> Dossiers
                </NavLink>
              )}
              <NavLink to="/etat">
                <Icon name="monitoring" /> État du service
              </NavLink>
            </nav>
            <Routes>
              <Route path="/dossiers" element={cases} />
              <Route path="/dossiers/:id" element={cases} />
              <Route path="/etat" element={<ServiceStatus config={config} />} />
              <Route
                path="*"
                element={<Navigate to={handlesCases ? '/dossiers' : '/etat'} replace />}
              />
            </Routes>
          </div>
        </BackendProvider>
      </RequireRole>
    </BrowserRouter>
  );
}
