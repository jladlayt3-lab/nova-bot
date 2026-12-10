import 'dotenv/config';
import { getPgPool, runPgMigrations } from '../apps/api/db.ts';

async function main() {
  const pool = getPgPool();
  if (!pool) {
    console.error('DATABASE_URL is not set. Skipping PostgreSQL migrations.');
    process.exit(1);
  }
  await runPgMigrations();
  console.log('PostgreSQL migrations (001_init.sql) applied successfully.');
  await pool.end();
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
