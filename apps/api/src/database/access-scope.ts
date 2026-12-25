/**
 * Périmètre d'une transaction. PostgreSQL le fait respecter par ses politiques RLS :
 * même une requête sans filtre ne peut pas en sortir.
 */
export type AccessScope =
  | { kind: 'platform' }
  | { kind: 'administrations'; administrationIds: readonly string[] }
  | { kind: 'terminal'; terminalId: string };

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function assertUuid(value: string): string {
  if (!UUID.test(value)) throw new Error('Identifiant de périmètre invalide');
  return value;
}

/** Valeurs des trois paramètres lus par les politiques. Tous sont posés à chaque fois. */
export function scopeSettings(scope: AccessScope) {
  return {
    platform: scope.kind === 'platform' ? 'on' : '',
    administrations:
      scope.kind === 'administrations' ? scope.administrationIds.map(assertUuid).join(',') : '',
    terminal: scope.kind === 'terminal' ? assertUuid(scope.terminalId) : '',
  };
}
