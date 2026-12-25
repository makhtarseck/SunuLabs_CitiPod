import type { ButtonHTMLAttributes } from 'react';
import { Icon, type IconName } from './icon.js';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** `danger` : fin d'appel, abandon ou suppression. */
  variant?: 'primary' | 'secondary' | 'danger';
  /** `large` : action principale d'un écran. */
  size?: 'normal' | 'large';
  icon?: IconName;
  iconEnd?: IconName;
}

export function Button({
  variant = 'primary',
  size = 'normal',
  type = 'button',
  className = '',
  icon,
  iconEnd,
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`cp-button cp-button--${variant} cp-button--${size} ${className}`.trim()}
      {...props}
    >
      {icon && <Icon name={icon} />}
      {children}
      {iconEnd && <Icon name={iconEnd} />}
    </button>
  );
}

/** Bouton rond, pour les commandes d'appel. Le nom reste visible sous l'icône. */
export function RoundButton({
  icon,
  label,
  variant = 'primary',
  ...props
}: Omit<ButtonProps, 'size' | 'iconEnd' | 'children' | 'className'> & {
  icon: IconName;
  label: string;
}) {
  return (
    <button type="button" className={`cp-round cp-round--${variant}`} {...props}>
      <span className="cp-round__icon">
        <Icon name={icon} />
      </span>
      {label}
    </button>
  );
}
