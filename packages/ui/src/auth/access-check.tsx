import { useEffect, useState } from 'react';
import { useAuth } from './auth-provider.js';

type AccessState = 'loading' | 'granted' | 'denied' | 'error';

const LABELS: Record<AccessState, string> = {
  loading: "Vérification du rôle par l'API…",
  granted: "Rôle confirmé par l'API",
  denied: "Rôle refusé par l'API",
  error: "Le rôle n'a pas pu être vérifié",
};

/** Appelle une route protégée : prouve que le jeton est accepté côté serveur. */
export function AccessCheck({ url }: { url: string }) {
  const { getToken } = useAuth();
  const [state, setState] = useState<AccessState>('loading');

  useEffect(() => {
    let active = true;
    const check = async () => {
      let next: AccessState = 'error';
      try {
        const response = await fetch(url, {
          headers: { Authorization: `Bearer ${await getToken()}` },
        });
        if (response.ok) next = 'granted';
        else if (response.status === 403) next = 'denied';
      } catch {
        // Réseau ou Keycloak indisponible : l'état « error » est affiché.
      }
      if (active) setState(next);
    };
    void check();
    return () => {
      active = false;
    };
  }, [getToken, url]);

  return (
    <p data-testid="access-check" data-state={state}>
      {LABELS[state]}
    </p>
  );
}
