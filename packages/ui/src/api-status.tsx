import { type Readiness, readinessSchema } from '@citipod/shared';
import { useEffect, useState } from 'react';

export type ApiState = 'loading' | 'ok' | 'degraded' | 'unreachable';

export interface ApiStatusLabels {
  title: string;
  loading: string;
  ok: string;
  degraded: string;
  unreachable: string;
}

export const DEFAULT_API_STATUS_LABELS: ApiStatusLabels = {
  title: "État de l'API",
  loading: 'Vérification…',
  ok: "L'API répond",
  degraded: "L'API répond, mais un service est indisponible",
  unreachable: "L'API ne répond pas",
};

export function useApiStatus(apiUrl: string, intervalMs = 10_000) {
  const [state, setState] = useState<ApiState>('loading');
  const [checks, setChecks] = useState<Readiness['checks'] | null>(null);

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        // Un 503 porte aussi un corps valide : l'API répond, une dépendance manque.
        const response = await fetch(`${apiUrl}/health/ready`, {
          signal: AbortSignal.timeout(5_000),
        });
        const readiness = readinessSchema.parse(await response.json());
        if (!active) return;
        setChecks(readiness.checks);
        setState(readiness.status === 'ok' ? 'ok' : 'degraded');
      } catch {
        if (!active) return;
        setChecks(null);
        setState('unreachable');
      }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), intervalMs);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [apiUrl, intervalMs]);

  return { state, checks };
}

export function ApiStatus({
  apiUrl,
  labels = DEFAULT_API_STATUS_LABELS,
  showDetails = false,
}: {
  apiUrl: string;
  labels?: ApiStatusLabels;
  showDetails?: boolean;
}) {
  const { state, checks } = useApiStatus(apiUrl);
  return (
    <section className={`cp-status cp-status--${state}`} aria-label={labels.title}>
      <p role="status" data-testid="api-status" data-state={state}>
        <span className="cp-status__dot" aria-hidden="true" />
        {labels[state]}
      </p>
      {showDetails && checks && (
        <ul>
          {Object.entries(checks).map(([name, status]) => (
            <li key={name}>
              {name} : {status === 'up' ? 'disponible' : 'indisponible'}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
