import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations', seed: 'tsx prisma/seed.ts' },
  // `prisma generate` n'a pas besoin de base : la variable peut être absente au build.
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
