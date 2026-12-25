import { z } from 'zod';

/** Texte multilingue. Le français est obligatoire et sert de repli. */
export const localizedText = (max = 200) => {
  const text = z.string().trim().min(1).max(max);
  return z.strictObject({ fr: text, wo: text.optional(), en: text.optional() });
};

/** Code d'une organisation, d'un centre ou d'une borne : MAIRIE-BARGNY. */
export const upperCode = z.string().regex(/^[A-Z0-9][A-Z0-9-]{1,40}$/);

/** Code d'un service ou d'un justificatif : extrait-naissance. */
export const lowerCode = z.string().regex(/^[a-z0-9][a-z0-9-]{1,60}$/);

export const label = z.string().trim().min(1).max(200);

/** Modification partielle, qui doit contenir au moins un champ. */
export const notEmpty = (value: object) => Object.values(value).some((item) => item !== undefined);
