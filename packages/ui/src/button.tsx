import type { ButtonHTMLAttributes } from 'react';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary';
  /** `large` : cible tactile adaptée à la borne. */
  size?: 'normal' | 'large';
}

export function Button({
  variant = 'primary',
  size = 'normal',
  type = 'button',
  className = '',
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`cp-button cp-button--${variant} cp-button--${size} ${className}`.trim()}
      {...props}
    />
  );
}
