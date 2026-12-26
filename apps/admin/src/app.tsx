import {
  ADMIN_APP_ROLES,
  type AuthenticatedConfig,
  CASE_ROLES,
  hasAnyRole,
  type Role,
} from '@citipod/shared';
import {
  ApiStatus,
  AppHeader,
  BackendProvider,
  Button,
  Card,
  ConnectionChip,
  Icon,
  type IconName,
} from '@citipod/ui';
import { AccessCheck, RequireRole, useAuth } from '@citipod/ui/auth';
import { type ComponentType, useState } from 'react';
import {
  createBrowserRouter,
  Navigate,
  NavLink,
  Outlet,
  type RouteObject,
  RouterProvider,
} from 'react-router';
import { Administrations } from './administrations.js';
import { Cases } from './cases.js';
import { FormEditor } from './form-editor.js';
import { Forms } from './forms.js';
import { Queues } from './queues.js';
import { Services } from './services.js';
import { StaffAccounts } from './staff.js';
import { Supervision, SUPERVISION_ROLES } from './supervision.js';
import { Terminals } from './terminals.js';

interface Page {
  path: string;
  label: string;
  icon: IconName;
  allowed: readonly Role[];
  Screen: ComponentType;
  /** Écran d'un élément. Sans lui, la liste et l'élément ouvert partagent le même. */
  Item?: ComponentType;
}

/** Pages du menu, avec les rôles que l'API admet. L'accueil est la première permise. */
const PAGES: readonly Page[] = [
  {
    path: 'dossiers',
    label: 'Dossiers',
    icon: 'folder_managed',
    allowed: CASE_ROLES,
    Screen: Cases,
  },
  {
    path: 'supervision',
    label: 'Supervision',
    icon: 'monitoring',
    allowed: SUPERVISION_ROLES,
    Screen: Supervision,
  },
  {
    path: 'bornes',
    label: 'Centres et bornes',
    icon: 'location_city',
    allowed: ['super_admin', 'agency_admin', 'technician'],
    Screen: Terminals,
  },
  {
    path: 'comptes',
    label: 'Comptes',
    icon: 'groups',
    allowed: ['super_admin', 'agency_admin'],
    Screen: StaffAccounts,
  },
  {
    path: 'services',
    label: 'Services',
    icon: 'category',
    allowed: ['super_admin', 'agency_admin'],
    Screen: Services,
  },
  {
    path: 'formulaires',
    label: 'Formulaires',
    icon: 'dynamic_form',
    allowed: ['super_admin', 'agency_admin'],
    Screen: Forms,
    Item: FormEditor,
  },
  {
    path: 'files',
    label: 'Files d’attente',
    icon: 'alt_route',
    allowed: ['super_admin', 'agency_admin', 'supervisor'],
    Screen: Queues,
  },
  {
    path: 'administrations',
    label: 'Administrations',
    icon: 'account_balance',
    allowed: ['super_admin'],
    Screen: Administrations,
  },
];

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

const usePages = () => {
  const { roles } = useAuth();
  return PAGES.filter(({ allowed }) => hasAnyRole(roles, allowed));
};

function Layout() {
  const { username, logout } = useAuth();
  return (
    <>
      <AppHeader subtitle="Back-office">
        <ConnectionChip />
        <strong>{username}</strong>
        <Button variant="secondary" icon="logout" onClick={logout}>
          Se déconnecter
        </Button>
      </AppHeader>
      <div className="cp-layout">
        <nav className="cp-nav" aria-label="Menu">
          {usePages().map(({ path, label, icon }) => (
            <NavLink key={path} to={`/${path}`}>
              <Icon name={icon} /> {label}
            </NavLink>
          ))}
          <NavLink to="/etat">
            <Icon name="info" /> État du service
          </NavLink>
        </nav>
        <Outlet />
      </div>
    </>
  );
}

function Home() {
  return <Navigate to={`/${usePages()[0]?.path ?? 'etat'}`} replace />;
}

const routesOf = ({ path, allowed, Screen, Item = Screen }: Page): RouteObject[] => [
  {
    path,
    element: (
      <RequireRole allowed={allowed}>
        <Screen />
      </RequireRole>
    ),
  },
  {
    path: `${path}/:id`,
    element: (
      <RequireRole allowed={allowed}>
        <Item />
      </RequireRole>
    ),
  },
];

export function App({ config }: { config: AuthenticatedConfig }) {
  const { getToken } = useAuth();
  const [router] = useState(() =>
    createBrowserRouter([
      {
        element: <Layout />,
        children: [
          ...PAGES.flatMap(routesOf),
          { path: 'etat', element: <ServiceStatus config={config} /> },
          { path: '*', element: <Home /> },
        ],
      },
    ]),
  );
  return (
    <RequireRole allowed={ADMIN_APP_ROLES}>
      <BackendProvider apiUrl={config.apiUrl} getToken={getToken}>
        <RouterProvider router={router} />
      </BackendProvider>
    </RequireRole>
  );
}
