import { randomInt } from 'node:crypto';
import type { AttachmentType } from '@citipod/shared';
import type { RequiredDocument } from '../catalog/catalog.service.js';

/** Un dossier incomplet se reprend pendant trente jours après sa dernière sauvegarde. */
export const SAVED_CASE_RETENTION_MS = 30 * 24 * 3_600_000;

/** Sans I, L, O ni U : une référence se lit au téléphone et se recopie sans erreur. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const LENGTH = 12;

/** Soixante bits aléatoires : une référence ne permet pas d'en trouver une autre. */
export function newReference(): string {
  const text = Array.from({ length: LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  return format(text);
}

/** Accepte minuscules, espaces et confusions courantes. Null si ce n'est pas une référence. */
export function parseReference(input: string): string | null {
  const text = input
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/^CP/, '')
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0');
  const valid = text.length === LENGTH && [...text].every((letter) => ALPHABET.includes(letter));
  return valid ? format(text) : null;
}

const format = (text: string) => `CP-${text.match(/.{4}/g)!.join('-')}`;

export const requiredDocuments = (service: { requiredDocuments: unknown }) =>
  service.requiredDocuments as RequiredDocument[];

export function missingDocuments(
  service: { requiredDocuments: unknown },
  attachments: readonly { kind: string; code: string }[],
): string[] {
  const provided = new Set(
    attachments.filter((item) => item.kind === 'SUPPORTING').map((item) => item.code),
  );
  return requiredDocuments(service)
    .filter(({ code, mandatory }) => mandatory && !provided.has(code))
    .map(({ code }) => code);
}

const SIGNATURES: readonly [AttachmentType, Buffer][] = [
  ['application/pdf', Buffer.from('%PDF-')],
  ['image/jpeg', Buffer.from([0xff, 0xd8, 0xff])],
  ['image/png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
];

/** Type d'après le contenu : celui annoncé par le client n'est pas une preuve. */
export function detectType(content: Buffer): AttachmentType | null {
  const found = SIGNATURES.find(([, start]) => content.subarray(0, start.length).equals(start));
  return found?.[0] ?? null;
}

/** Tous les fichiers d'un dossier partagent ce préfixe, ce qui permet de les supprimer ensemble. */
export const storagePrefix = (caseId: string) => `cases/${caseId}/`;
