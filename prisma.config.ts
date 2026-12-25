import { defineConfig } from 'prisma/config';

// Migrations run as zaki_owner. The API opens its own connection as zaki_app.
// `prisma validate` and `prisma generate` need no database, hence the empty fallback.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: process.env.DATABASE_MIGRATION_URL ?? '' },
});
