import { type ReactNode, useEffect, useRef } from 'react';
import { Icon, type IconName } from './icon.js';

export type Status = 'success' | 'warning' | 'error' | 'neutral';

const STATUS_ICONS = {
  success: 'check_circle',
  warning: 'warning',
  error: 'error',
  neutral: 'info',
} as const satisfies Record<Status, IconName>;

/** État court. La couleur double le texte, elle ne le remplace pas. */
export function Chip({ status = 'neutral', children }: { status?: Status; children: ReactNode }) {
  return <span className={`cp-chip cp-chip--${status}`}>{children}</span>;
}

/** Message dans la page. Une erreur est annoncée aussitôt par un lecteur d'écran. */
export function Notice({
  status = 'neutral',
  title,
  children,
}: {
  status?: Status;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div
      className={`cp-notice cp-notice--${status}`}
      role={status === 'error' ? 'alert' : 'status'}
    >
      <Icon name={STATUS_ICONS[status]} />
      <div>
        <strong>{title}</strong>
        {children && <div>{children}</div>}
      </div>
    </div>
  );
}

/** Étapes de la démarche. `current` commence à 0. */
export function Stepper({
  label,
  steps,
  current,
}: {
  label: string;
  steps: readonly string[];
  current: number;
}) {
  return (
    <ol className="cp-stepper" aria-label={label}>
      {steps.map((step, index) => (
        <li
          key={step}
          data-state={index < current ? 'done' : index === current ? 'current' : 'next'}
          {...(index === current && { 'aria-current': 'step' })}
        >
          <span className="cp-stepper__mark">
            {index < current ? <Icon name="check" /> : index + 1}
          </span>
          {step}
        </li>
      ))}
    </ol>
  );
}

/**
 * Fenêtre qui bloque le reste de l'écran. Le navigateur garde le focus à l'intérieur et le rend
 * ensuite. Sans `onCancel`, la touche Échap est sans effet : une réponse est attendue.
 */
export function Dialog({
  title,
  onCancel,
  actions,
  children,
}: {
  title: string;
  onCancel?: () => void;
  actions: ReactNode;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="cp-dialog"
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        onCancel?.();
      }}
    >
      <h2>{title}</h2>
      {children}
      <div className="cp-dialog__actions">{actions}</div>
    </dialog>
  );
}
