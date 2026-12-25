import {
  type ArgumentsHost,
  Catch,
  ConflictException,
  HttpException,
  NotFoundException,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { Prisma } from '#prisma/client.js';

const MAPPING: Record<string, () => HttpException> = {
  P2002: () => new ConflictException('Cet élément existe déjà'),
  P2003: () => new ConflictException('Élément lié absent, ou encore utilisé'),
  P2025: () => new NotFoundException('Élément introuvable'),
};

/** Traduit les erreurs prévues de la base, sans exposer le nom des tables ni les valeurs. */
@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaExceptionFilter extends BaseExceptionFilter {
  override catch(error: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost): void {
    const mapped = host.getType() === 'http' ? MAPPING[error.code]?.() : undefined;
    super.catch(mapped ?? error, host);
  }
}
