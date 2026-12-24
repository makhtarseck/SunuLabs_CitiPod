import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'citipod:public';

/** Ouvre une route sans jeton. Toutes les autres routes HTTP sont protégées par défaut. */
export const Public = () => SetMetadata(IS_PUBLIC, true);
