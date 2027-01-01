import { sql } from 'drizzle-orm';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { env } from '../../src/env';
import { MIGRATIONS_DIR } from '../../src/utils/runtime-dirs';

const MIGRATIONS_TABLE = sql`"drizzle"."__drizzle_migrations"`;

const main = async (): Promise<void> => {
  const [baseline] = readMigrationFiles({ migrationsFolder: MIGRATIONS_DIR });
  if (!baseline) throw new Error(`No migration found in ${MIGRATIONS_DIR}`);

  const client = new pg.Client({ connectionString: env.DATABASE_URL });
  await client.connect();
  const db = drizzle(client);
  try {
    await db.execute(sql`CREATE SCHEMA IF NOT EXISTS "drizzle"`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS ${MIGRATIONS_TABLE} (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint)`);
    const recorded = await db.execute(sql`SELECT 1 FROM ${MIGRATIONS_TABLE} WHERE hash = ${baseline.hash}`);
    if (recorded.rows.length > 0) {
      console.log(`Baseline ${baseline.folderMillis} is already recorded as applied.`);
      return;
    }
    await db.execute(sql`INSERT INTO ${MIGRATIONS_TABLE} (hash, created_at) VALUES (${baseline.hash}, ${baseline.folderMillis})`);
    console.log(`Recorded baseline ${baseline.folderMillis} as applied. Future migrations run with pnpm db:migrate.`);
  } finally {
    await client.end();
  }
};

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
