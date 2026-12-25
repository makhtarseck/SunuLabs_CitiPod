import type { ReactNode } from 'react';
import { useConnection } from './backend.js';
import { Chip } from './feedback.js';

export function AppHeader({ subtitle, children }: { subtitle: string; children?: ReactNode }) {
  return (
    <header className="cp-header">
      <div className="cp-header__title">
        <p className="cp-header__brand">CitiPod</p>
        <p className="cp-header__subtitle">{subtitle}</p>
      </div>
      {children && <div className="cp-header__aside">{children}</div>}
    </header>
  );
}

const CONNECTION = {
  connecting: { status: 'neutral', text: 'Connexion…' },
  online: { status: 'success', text: 'En ligne' },
  offline: { status: 'error', text: 'Hors ligne' },
} as const;

/** État du temps réel, pour les applications du personnel. */
export function ConnectionChip() {
  const { status, text } = CONNECTION[useConnection()];
  return (
    <span role="status">
      <Chip status={status}>{text}</Chip>
    </span>
  );
}
