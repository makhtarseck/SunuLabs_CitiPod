import type { Role } from '@citipod/shared';
import { SetMetadata } from '@nestjs/common';

export const REQUIRED_ROLES = 'citipod:roles';

/** Exige au moins un des rôles indiqués. */
export const Roles = (...roles: Role[]) => SetMetadata(REQUIRED_ROLES, roles);
