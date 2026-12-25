import { createHash, randomUUID } from 'node:crypto';
import { type AttachmentType, MAX_ATTACHMENT_BYTES } from '@citipod/shared';
import {
  InternalServerErrorException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type { Attachment, Prisma } from '#prisma/client.js';
import type { StoredFile } from '../../common/files.js';
import type { Transaction } from '../../database/scoped-database.service.js';
import type { StorageService } from '../../storage/storage.service.js';
import { detectType, storagePrefix } from './case-policy.js';

const EXTENSIONS: Record<AttachmentType, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
};

export const sha256Of = (content: Buffer) => createHash('sha256').update(content).digest('hex');

/** Relit un fichier, et vérifie qu'il n'a pas changé depuis son dépôt. */
export async function loadFile(
  storage: StorageService,
  { storageKey, sha256, contentType, code }: Attachment,
): Promise<StoredFile> {
  const content = await storage.get(storageKey);
  if (sha256Of(content) !== sha256)
    throw new InternalServerErrorException('Pièce altérée dans le stockage');
  return { content, contentType, name: `${code}.${EXTENSIONS[contentType as AttachmentType]}` };
}

type Delivered = Omit<Prisma.AttachmentCreateManyInput, 'administrationId'>;

/** Enregistre dans le stockage un document délivré par l'administration. */
export async function storeDelivered(
  storage: StorageService,
  caseId: string,
  code: string,
  content: Buffer,
): Promise<Delivered> {
  if (content.length > MAX_ATTACHMENT_BYTES)
    throw new PayloadTooLargeException('Document trop lourd');
  const contentType = detectType(content);
  // Un seul format : c'est celui que la borne sait afficher et imprimer.
  if (contentType !== 'application/pdf')
    throw new UnsupportedMediaTypeException('Format accepté : PDF');
  const id = randomUUID();
  const storageKey = storagePrefix(caseId) + id;
  await storage.put(storageKey, content, contentType);
  return {
    id,
    caseId,
    kind: 'DELIVERED',
    code,
    storageKey,
    contentType,
    sizeBytes: content.length,
    sha256: sha256Of(content),
  };
}

/** Un dossier déposé part vers son administration, si elle a un connecteur. */
export async function enqueueTransmission(
  tx: Transaction,
  { id: caseId, administrationId }: { id: string; administrationId: string },
): Promise<void> {
  const { connector } = await tx.administration.findUniqueOrThrow({
    where: { id: administrationId },
    select: { connector: true },
  });
  // Dans la transaction du dépôt : ni dossier déposé et oublié, ni envoi d'un dossier non déposé.
  if (connector)
    await tx.transmission.createMany({
      data: [{ administrationId, caseId, connector }],
      skipDuplicates: true,
    });
}
