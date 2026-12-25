import type { Role } from '@citipod/shared';
import { SetMetadata } from '@nestjs/common';

export const REQUIRED_ROLES = 'citipod:roles';
export const TERMINAL_ALLOWED = 'citipod:terminal';
export const AGENT_ONLY = 'citipod:agent';

/** Exige un membre du personnel ayant au moins un des rôles indiqués. */
export const Roles = (...roles: Role[]) => SetMetadata(REQUIRED_ROLES, roles);

/**
 * Ouvre une route aux bornes, qui sont refusées partout ailleurs. Sans `@Roles()`, la route
 * leur est réservée ; avec `@Roles()`, elle accepte aussi le personnel ayant le rôle.
 */
export const AllowTerminal = () => SetMetadata(TERMINAL_ALLOWED, true);

/** Réserve une route au Device Agent. L'interface citoyen, elle, y est refusée. */
export const AgentOnly = () => SetMetadata(AGENT_ONLY, true);
