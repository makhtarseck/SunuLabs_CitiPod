import type { ReactNode } from 'react';

export function AppHeader({ subtitle, children }: { subtitle: string; children?: ReactNode }) {
  return (
    <header className="cp-header">
      <div>
        <p className="cp-header__brand">
          Citi<span>Pod</span>
        </p>
        <p className="cp-header__subtitle">{subtitle}</p>
      </div>
      {children}
    </header>
  );
}
