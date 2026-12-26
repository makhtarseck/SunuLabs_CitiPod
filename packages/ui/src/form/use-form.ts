import { currentFormSchema, type FormHolder } from '@citipod/shared';
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import type { ApiClient, ApiError } from '../api/client.js';
import { useApi, useResource, useSignal } from '../backend.js';
import { type Action, useAction } from '../hooks.js';
import { type FormState, FormStore } from './form-store.js';

export interface SharedForm {
  state: FormState;
  store: FormStore;
  /** Vrai tant que rien n'a été lu. */
  loading: boolean;
  error: ApiError | undefined;
  reload: () => void;
  /** Confirme, sans les changer, des réponses lues ou entendues. */
  confirm: Action<[keys: readonly string[]]>;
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
  const confirm = useAction(async (client, keys: readonly string[]) => {
    // La révision affichée : une réponse changée entre-temps n'est pas confirmée par erreur.
    const values = store.state.form?.values ?? {};
    const fields = keys.map((field) => ({ field, revision: values[field]?.revision }));
    try {
      const answer = await client.send('POST', `${path}/validate`, { fields }, currentFormSchema);
      store.receive(answer.form);
    } catch (reason) {
      reload();
      throw reason;
    }
  });
  return {
    state,
    store,
    loading: !data && !error,
    error: data ? undefined : error,
    reload,
    confirm,
  };
}
