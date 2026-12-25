import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { type ApiClient, ApiError, createApiClient, type TokenSource } from './api/client.js';
import {
  type ConnectionState,
  RealtimeClient,
  type SignalName,
  type SignalPayload,
} from './realtime/client.js';

interface Backend {
  api: ApiClient;
  realtime: RealtimeClient;
}

const BackendContext = createContext<Backend | null>(null);

/** Accès à l'API et au temps réel, avec l'identité fournie par `getToken`. */
export function BackendProvider({
  apiUrl,
  getToken,
  children,
}: {
  apiUrl: string;
  getToken: TokenSource;
  children: ReactNode;
}) {
  const backend = useMemo(
    () => ({
      api: createApiClient(apiUrl, getToken),
      realtime: new RealtimeClient(apiUrl, getToken),
    }),
    [apiUrl, getToken],
  );
  useEffect(() => {
    backend.realtime.start();
    return () => backend.realtime.stop();
  }, [backend]);
  return <BackendContext value={backend}>{children}</BackendContext>;
}

function useBackend(): Backend {
  const value = useContext(BackendContext);
  if (!value) throw new Error('Un BackendProvider est nécessaire');
  return value;
}

export const useApi = (): ApiClient => useBackend().api;

export function useConnection(): ConnectionState {
  const { realtime } = useBackend();
  return useSyncExternalStore(
    useCallback((listener) => realtime.onState(listener), [realtime]),
    () => realtime.state,
  );
}

/** Réagit à un signal de l'API. */
export function useSignal<N extends SignalName>(
  name: N,
  handler: (payload: SignalPayload<N>) => void,
): void {
  const { realtime } = useBackend();
  const latest = useRef(handler);
  useEffect(() => {
    latest.current = handler;
  });
  useEffect(() => realtime.on(name, (payload) => latest.current(payload)), [realtime, name]);
}

export interface Resource<T> {
  /** Dernière valeur connue, gardée pendant une relecture ou une panne. */
  data: T | undefined;
  error: ApiError | undefined;
  loading: boolean;
  reload: () => void;
}

/** Après une panne brève, l'écran se rétablit sans que personne ne le touche. */
const RETRY_MS = 5_000;
const NO_SIGNALS: readonly SignalName[] = [];
const EMPTY = { data: undefined, error: undefined, loading: true };

/**
 * Lit une ressource, puis la relit à chaque signal de `refreshOn` et à chaque retour de la
 * connexion, car des signaux ont pu être manqués. Une panne passagère est retentée. `load` et `refreshOn` doivent être stables.
 */
export function useResource<T>(
  load: (api: ApiClient, signal: AbortSignal) => Promise<T>,
  refreshOn: readonly SignalName[] = NO_SIGNALS,
): Resource<T> {
  const { api, realtime } = useBackend();
  const [state, setState] = useState<Omit<Resource<T>, 'reload'> & { load: typeof load }>({
    ...EMPTY,
    load,
  });
  const pending = useRef<AbortController>(undefined);

  const read = useCallback(() => {
    // Une réponse ancienne ne doit jamais remplacer une plus récente.
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    load(api, controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setState({ load, data, error: undefined, loading: false });
      },
      (reason: unknown) => {
        if (controller.signal.aborted) return;
        const error = reason instanceof ApiError ? reason : new ApiError(0, 'Erreur inattendue');
        setState((previous) => ({
          load,
          data: previous.load === load ? previous.data : undefined,
          error,
          loading: false,
        }));
      },
    );
  }, [api, load]);

  const reload = useCallback(() => {
    setState((previous) => ({ ...previous, loading: true }));
    read();
  }, [read]);

  useEffect(() => {
    read();
    return () => pending.current?.abort();
  }, [read]);

  useEffect(() => {
    const stops = refreshOn.map((name) => realtime.on(name, reload));
    stops.push(
      realtime.onState(() => {
        if (realtime.state === 'online') reload();
      }),
    );
    return () => stops.forEach((stop) => stop());
  }, [realtime, reload, refreshOn]);

  useEffect(() => {
    if (!state.error?.temporary) return;
    const timer = setTimeout(reload, RETRY_MS);
    return () => clearTimeout(timer);
  }, [state, reload]);

  // Une autre ressource est demandée : l'ancienne valeur ne la concerne pas.
  const { data, error, loading } = state.load === load ? state : EMPTY;
  return { data, error, loading, reload };
}
