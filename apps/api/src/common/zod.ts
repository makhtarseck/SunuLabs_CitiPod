import { applyDecorators, BadRequestException, type PipeTransform } from '@nestjs/common';
import { ApiBody } from '@nestjs/swagger';
import { z } from 'zod';

/** Valide une entrée. L'erreur nomme les champs, sans jamais reprendre leur valeur. */
export class ZodPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: z.ZodType<T>) {}

  transform(value: unknown): T {
    const result = this.schema.safeParse(value);
    if (result.success) return result.data;
    throw new BadRequestException({
      statusCode: 400,
      message: 'Données invalides',
      errors: result.error.issues.map(({ path, code }) => ({ path: path.join('.'), code })),
    });
  }
}

/** Décrit dans OpenAPI un corps validé par Zod. */
export function ApiZodBody(schema: z.ZodType) {
  const { $schema: _, ...json } = z.toJSONSchema(schema, { io: 'input', target: 'openapi-3.0' });
  return applyDecorators(ApiBody({ schema: json as never }));
}
