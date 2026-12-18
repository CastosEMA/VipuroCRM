import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

// Single .env at the monorepo root.
if (existsSync('../../.env')) process.loadEnvFile('../../.env');

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'node --import @swc-node/register/esm-register prisma/seed.ts',
  },
  datasource: {
    url: process.env.DATABASE_URL ?? 'postgresql://vipuro:vipuro@localhost:5433/vipuro',
  },
});
