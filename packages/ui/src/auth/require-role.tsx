import { hasAnyRole, type Role } from '@citipod/shared';
import type { ReactNode } from 'react';
import { Button } from '../button.js';
import { useAuth } from './auth-provider.js';

/**
 * Masque l'interface aux rôles non admis. Ce n'est qu'un confort d'affichage :
 * l'API contrôle le rôle à chaque requête.
 */
export function RequireRole({
  allowed,
  children,
}: {
  allowed: readonly Role[];
  children: ReactNode;
}) {
  const { roles, username, logout } = useAuth();
  if (hasAnyRole(roles, allowed)) return children;
  return (
    <main className="cp-main">
      <h1>Accès refusé</h1>
      <p role="alert" data-testid="access-denied">
        Le compte {username} n'a pas le rôle nécessaire pour cette application.
      </p>
      <Button onClick={logout}>Changer de compte</Button>
    </main>
  );
}
