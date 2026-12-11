// Local Postgres without Docker: `pnpm db:local`. Data persists in apps/api/.pgdata.
// Matches docker-compose credentials and port, so DATABASE_URL stays the same.
import EmbeddedPostgres from 'embedded-postgres';
import { existsSync } from 'node:fs';

const dir = new URL('../.pgdata', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const pg = new EmbeddedPostgres({ databaseDir: dir, user: 'vipuro', password: 'vipuro', port: 5433, persistent: true, onLog: () => {} });

if (!existsSync(dir)) await pg.initialise();
await pg.start();
try {
  await pg.createDatabase('vipuro');
} catch {
  /* already exists */
}
console.log('Postgres is running on localhost:5433 (Ctrl+C to stop)');
const stop = async () => {
  await pg.stop();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
