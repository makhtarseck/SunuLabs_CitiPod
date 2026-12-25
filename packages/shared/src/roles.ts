/** Rôles du realm Keycloak. Toute modification doit être reportée dans infra/keycloak. */
export const ROLES = [
  'super_admin',
  'agency_admin',
  'supervisor',
  'technician',
  'operator',
] as const;

export type Role = (typeof ROLES)[number];

/** Rôles admis dans la console opérateur. */
export const OPERATOR_APP_ROLES = ['operator', 'supervisor'] as const satisfies readonly Role[];

/** Rôles qui traitent les dossiers déposés. Le super_admin gère la plateforme, pas ces données. */
export const CASE_ROLES = ['agency_admin', 'supervisor'] as const satisfies readonly Role[];

/** Rôles admis dans le back-office. */
export const ADMIN_APP_ROLES = [
  'super_admin',
  'agency_admin',
  'supervisor',
  'technician',
] as const satisfies readonly Role[];

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

export function hasAnyRole(owned: readonly Role[], allowed: readonly Role[]): boolean {
  return owned.some((role) => allowed.includes(role));
}

/** Rôle Keycloak du compte de service d'une borne. Jamais attribué à une personne. */
export const TERMINAL_ROLE = 'terminal';
