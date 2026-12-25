import { useCallback, useEffect, useRef, useState } from 'react';
import { type ApiClient, ApiError } from './api/client.js';
import { useApi } from './backend.js';

/** Rappelle `callback` à intervalle régulier, tant que `ms` n'est pas null. */
export function useInterval(callback: () => void, ms: number | null): void {
  const latest = useRef(callback);
  useEffect(() => {
    latest.current = callback;
  });
  useEffect(() => {
    if (ms === null) return;
    const timer = setInterval(() => latest.current(), ms);
    return () => clearInterval(timer);
  }, [ms]);
}

/** Heure courante, à la seconde, pour un compteur affiché. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useInterval(() => setNow(Date.now()), 1_000);
  return now;
}

/** Durée écoulée, « 02:15 ». Une horloge un peu décalée ne donne pas de durée négative. */
export function formatElapsed(since: string | null, now: number): string {
  const seconds = Math.max(0, Math.floor((now - Date.parse(since ?? '')) / 1_000)) || 0;
  const two = (value: number) => String(value).padStart(2, '0');
  const hours = Math.floor(seconds / 3_600);
  const rest = `${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}`;
  return hours > 0 ? `${hours}:${rest}` : rest;
}

export interface Action<A extends unknown[]> {
  /** Lance l'action. Ignoré si elle est déjà en cours : un double appui ne compte qu'une fois. */
  run: (...args: A) => void;
  busy: boolean;
  error: ApiError | undefined;
}

/** Action déclenchée par un bouton. `after` est appelé dans tous les cas, pour relire l'état. */
export function useAction<A extends unknown[]>(
  action: (api: ApiClient, ...args: A) => Promise<unknown>,
  after?: () => void,
): Action<A> {
  const api = useApi();
  const [state, setState] = useState<{ busy: boolean; error?: ApiError }>({ busy: false });
  const busy = useRef(false);
  const latest = useRef({ action, after });
  useEffect(() => {
    latest.current = { action, after };
  });
  const run = useCallback(
    (...args: A) => {
      if (busy.current) return;
      busy.current = true;
      setState({ busy: true });
      latest.current
        .action(api, ...args)
        .then(
          () => setState({ busy: false }),
          (reason: unknown) =>
            setState({
              busy: false,
              error: reason instanceof ApiError ? reason : new ApiError(0, 'Erreur inattendue'),
            }),
        )
        .finally(() => {
          busy.current = false;
          latest.current.after?.();
        });
    },
    [api],
  );
  return { run, busy: state.busy, error: state.error };
}
