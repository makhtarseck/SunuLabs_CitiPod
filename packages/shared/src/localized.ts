import { z } from './zod.js';

/** Texte multilingue. Le français est obligatoire et sert de repli. */
export const localizedText = (max = 200) => {
  const text = z.string().trim().min(1).max(max);
  return z.strictObject({ fr: text, wo: text.optional(), en: text.optional() });
};
export type LocalizedText = z.infer<ReturnType<typeof localizedText>>;
