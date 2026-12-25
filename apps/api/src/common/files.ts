import type { IncomingMessage } from 'node:http';
import { ATTACHMENT_TYPES, MAX_ATTACHMENT_BYTES } from '@citipod/shared';
import { applyDecorators, Header, PayloadTooLargeException, StreamableFile } from '@nestjs/common';
import { ApiBody, ApiConsumes, ApiProduces } from '@nestjs/swagger';

export interface StoredFile {
  content: Buffer;
  contentType: string;
  name: string;
}

/** Fichier envoyé tel quel dans le corps de la requête. */
export const ApiFileBody = () =>
  applyDecorators(
    ApiConsumes(...ATTACHMENT_TYPES),
    ApiBody({ schema: { type: 'string', format: 'binary' } }),
  );

/** Fichier personnel : jamais gardé en cache, et téléchargé plutôt qu'ouvert dans la page. */
export const Download = (...types: string[]) =>
  applyDecorators(ApiProduces(...types), Header('Cache-Control', 'no-store'));

export const stream = ({ content, contentType, name }: StoredFile) =>
  new StreamableFile(content, {
    type: contentType,
    disposition: `attachment; filename="${name}"`,
    length: content.length,
  });

/** Lu ici, et non par un intergiciel : l'identité est déjà contrôlée quand le fichier est reçu. */
export async function readFile(request: IncomingMessage): Promise<Buffer> {
  const tooLarge = () => new PayloadTooLargeException('Dix mégaoctets au plus');
  if (Number(request.headers['content-length'] ?? 0) > MAX_ATTACHMENT_BYTES) throw tooLarge();
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_ATTACHMENT_BYTES) throw tooLarge();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
