import { z } from 'zod';

export { localizedText, lowerCode, upperCode } from '@citipod/shared';

export const label = z.string().trim().min(1).max(200);

/** Modification partielle, qui doit contenir au moins un champ. */
export const notEmpty = (value: object) => Object.values(value).some((item) => item !== undefined);
