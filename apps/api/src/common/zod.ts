import { applyDecorators, BadRequestException, type PipeTransform } from '@nestjs/common';
import { ApiBody, ApiQuery } from '@nestjs/swagger';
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
      errors: result.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        code: issue.code,
        // Seuls nos propres messages, écrits sans valeur saisie, sont transmis.
        ...(issue.code === 'custom' && { message: issue.message }),
      })),
    });
  }
}

/** Décrit dans OpenAPI un corps validé par Zod. */
export function ApiZodBody(schema: z.ZodType) {
  const { $schema: _, ...json } = z.toJSONSchema(schema, { io: 'input', target: 'openapi-3.0' });
  return applyDecorators(ApiBody({ schema: json as never }));
}

/** Décrit dans OpenAPI les paramètres d'URL validés par Zod. */
export function ApiZodQuery(schema: z.ZodObject) {
  const { properties = {} } = z.toJSONSchema(schema, { io: 'input', target: 'openapi-3.0' });
  return applyDecorators(
    ...Object.entries(properties).map(([name, property]) =>
      ApiQuery({
        name,
        required: !schema.shape[name]?.safeParse(undefined).success,
        schema: property as never,
      }),
    ),
  );
}
