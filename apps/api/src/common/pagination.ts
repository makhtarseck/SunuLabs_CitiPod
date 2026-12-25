import { z } from 'zod';

/** Pagination par curseur : les identifiants UUIDv7 suivent l'ordre de création. */
export const pageSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.uuid().optional(),
});
export type PageQuery = z.infer<typeof pageSchema>;

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/** Arguments Prisma : une ligne de plus que demandé, pour savoir s'il reste une page. */
export function pageArgs({ limit, cursor }: PageQuery) {
  return {
    take: limit + 1,
    orderBy: { id: 'asc' as const },
    ...(cursor && { cursor: { id: cursor }, skip: 1 }),
  };
}

export function toPage<T extends { id: string }>(rows: T[], { limit }: PageQuery): Page<T> {
  const items = rows.slice(0, limit);
  return { items, nextCursor: rows.length > limit ? (items.at(-1)?.id ?? null) : null };
}
