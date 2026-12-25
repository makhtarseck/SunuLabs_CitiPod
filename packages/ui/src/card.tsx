import type { ReactNode } from 'react';
import { Icon, type IconName } from './icon.js';

export type Tone = 'indigo' | 'green' | 'amber' | 'blue' | 'pink' | 'purple' | 'orange' | 'cyan';

export function IconBadge({ icon, tone = 'indigo' }: { icon: IconName; tone?: Tone }) {
  return (
    <span className={`cp-icon-badge cp-tone--${tone}`}>
      <Icon name={icon} />
    </span>
  );
}

export function Card({
  title,
  aside,
  children,
}: {
  title?: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="cp-card" {...(title && { 'aria-label': title })}>
      {title && (
        <div className="cp-card__head">
          <h2>{title}</h2>
          {aside}
        </div>
      )}
      {children}
    </section>
  );
}

/** Grande carte tactile : un service ou une démarche à choisir. */
export function ChoiceCard({
  icon,
  tone,
  title,
  description,
  selected = false,
  onClick,
}: {
  icon: IconName;
  tone?: Tone;
  title: string;
  description?: string;
  selected?: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" className="cp-choice" aria-pressed={selected} onClick={onClick}>
      <IconBadge icon={icon} {...(tone && { tone })} />
      <span className="cp-choice__text">
        <strong>{title}</strong>
        {description && <span>{description}</span>}
      </span>
      <Icon name="chevron_right" />
    </button>
  );
}
