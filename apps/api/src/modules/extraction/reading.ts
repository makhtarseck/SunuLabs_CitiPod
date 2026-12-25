import { AUDIO_TYPES, type AudioType, type FormField, type FieldType } from '@citipod/shared';

/** Champs qu'un texte lu ou entendu peut remplir. La confirmation reste un acte du citoyen. */
const READABLE = [
  'text',
  'number',
  'date',
  'address',
  'phone',
  'email',
  'select',
  'checkbox',
  'idReference',
] as const satisfies readonly FieldType[];

export const isReadable = (type: FieldType): boolean =>
  (READABLE as readonly FieldType[]).includes(type);

const fold = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').trim().toLocaleLowerCase('fr');

/**
 * Traduit un texte dans la forme attendue par le champ. Aucune interprétation hasardeuse : ce qui
 * n'est pas reconnu est rendu tel quel, et les règles du champ le refusent.
 */
export function toFieldInput({ type, options = [] }: FormField, raw: string): unknown {
  const text = raw.trim();
  switch (type) {
    case 'number':
      return /^-?\d+([.,]\d+)?$/.test(text) ? Number(text.replace(',', '.')) : text;
    case 'checkbox':
      return text === 'true' ? true : text === 'false' ? false : text;
    case 'select': {
      const wanted = fold(text);
      const matches = options.filter(({ value, label }) =>
        [value, ...Object.values(label)].some((item) => fold(String(item)) === wanted),
      );
      return matches.length === 1 ? matches[0]!.value : text;
    }
    case 'address': {
      const comma = text.lastIndexOf(',');
      return comma < 0
        ? text
        : { line: text.slice(0, comma).trim(), city: text.slice(comma + 1).trim() };
    }
    default:
      return isReadable(type) ? text : undefined;
  }
}

/** Reconnaît le format au contenu : l'en-tête envoyé par le client n'est pas une preuve. */
export function detectAudio(content: Buffer): AudioType | null {
  const [webm, ogg, wav] = AUDIO_TYPES;
  if (content.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return webm;
  const start = content.toString('latin1', 0, 12);
  if (start.startsWith('OggS')) return ogg;
  return start.startsWith('RIFF') && start.endsWith('WAVE') ? wav : null;
}
