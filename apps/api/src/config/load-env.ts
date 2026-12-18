import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

// Load the monorepo-root .env before any module reads process.env.
// Real environment variables always win.
for (const file of [resolve(process.cwd(), '.env'), resolve(process.cwd(), '../../.env')]) {
  if (existsSync(file)) {
    const before = { ...process.env };
    process.loadEnvFile(file);
    Object.assign(process.env, before);
    break;
  }
}
