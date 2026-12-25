import { currentFormSchema, type FormHolder } from '@citipod/shared';
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import type { ApiClient, ApiError } from '../api/client.js';
import { useApi, useResource, useSignal } from '../backend.js';
import { type FormState, FormStore } from './form-store.js';

export interface SharedForm {
  state: FormState;
  store: FormStore;
  /** Vrai tant que rien n'a été lu. */
  loading: boolean;
  error: ApiError | undefined;
  reload: () => void;
}

const SIGNALS = ['session.changed'] as const;

/** Formulaire de la session, tenu à jour. `path` est la route de l'API pour ce participant. */
export function useSharedForm(path: string, role: FormHolder | null): SharedForm {
  const api = useApi();
  const load = useCallback(
    (client: ApiClient, signal: AbortSignal) => client.get(path, currentFormSchema, signal),
    [path],
  );
  const { data, error, reload } = useResource(load, SIGNALS);
  const store = useMemo(
    () =>
      new FormStore(
        role,
        async (changes) =>
          (await api.send('PUT', `${path}/values`, { changes }, currentFormSchema)).form,
        reload,
      ),
    [api, path, role, reload],
  );
  useEffect(() => {
    if (data) store.receive(data.form);
  }, [data, store]);
  useEffect(() => () => store.stop(), [store]);
  useSignal('form.changed', (change) => store.signal(change));
  const state = useSyncExternalStore(
    useCallback((listener) => store.subscribe(listener), [store]),
    () => store.state,
  );
  return { state, store, loading: !data && !error, error: data ? undefined : error, reload };
}
