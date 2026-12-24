import { type AuthenticatedConfig, isRole, type Role } from '@citipod/shared';
import Keycloak from 'keycloak-js';
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from 'react';

export interface AuthContextValue {
  username: string;
  roles: readonly Role[];
  /** Renvoie un jeton valide, renouvelé si nécessaire. */
  getToken: () => Promise<string>;
  logout: () => void;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth doit être utilisé dans un AuthProvider');
  return value;
}

/** Connexion Keycloak (Authorization Code + PKCE). Les jetons restent en mémoire. */
export function AuthProvider({
  config,
  children,
}: {
  config: AuthenticatedConfig;
  children: ReactNode;
}) {
  const keycloak = useMemo(
    () =>
      new Keycloak({
        url: config.keycloakUrl,
        realm: config.keycloakRealm,
        clientId: config.keycloakClientId,
      }),
    [config],
  );
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    // keycloak-js interdit un second init() sur la même instance (StrictMode).
    if (keycloak.didInitialize) return;
    keycloak
      .init({ onLoad: 'login-required', pkceMethod: 'S256', checkLoginIframe: false })
      .then((authenticated) => setState(authenticated ? 'ready' : 'error'))
      .catch(() => setState('error'));
  }, [keycloak]);

  const value = useMemo<AuthContextValue | null>(() => {
    if (state !== 'ready') return null;
    return {
      username: String(keycloak.tokenParsed?.preferred_username ?? ''),
      roles: (keycloak.realmAccess?.roles ?? []).filter(isRole),
      getToken: async () => {
        try {
          await keycloak.updateToken(30);
        } catch {
          await keycloak.login();
        }
        return keycloak.token ?? '';
      },
      logout: () => void keycloak.logout({ redirectUri: window.location.origin }),
    };
  }, [keycloak, state]);

  if (state === 'error') {
    return (
      <main className="cp-main">
        <p role="alert">Connexion impossible. Le service d'authentification est indisponible.</p>
      </main>
    );
  }
  if (!value) {
    return (
      <main className="cp-main">
        <p role="status">Connexion en cours…</p>
      </main>
    );
  }
  return <AuthContext value={value}>{children}</AuthContext>;
}
