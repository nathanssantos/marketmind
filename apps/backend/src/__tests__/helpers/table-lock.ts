import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { getTestDatabase } from './test-db';

const QUIET_READS = 5;

export const lockTable = async (table: string): Promise<() => Promise<void>> => {
  const connection = new pg.Client({ connectionString: process.env['TEST_DATABASE_URL'] });
  await connection.connect();
  await connection.query('BEGIN');
  await drizzle(connection).execute(sql`LOCK TABLE ${sql.identifier(table)} IN ACCESS EXCLUSIVE MODE`);
  let isHeld = true;
  return async () => {
    if (!isHeld) return;
    isHeld = false;
    await connection.query('ROLLBACK');
    await connection.end();
  };
};

export const waitForQuietDatabase = async (): Promise<void> => {
  let quietReads = 0;
  while (quietReads < QUIET_READS) {
    const { rows } = await getTestDatabase().execute<{ busy: string }>(
      sql`SELECT count(*) AS busy FROM pg_stat_activity WHERE datname = current_database() AND state = 'active' AND pid <> pg_backend_pid()`,
    );
    quietReads = Number(rows[0]?.busy) === 0 ? quietReads + 1 : 0;
    await new Promise((resolve) => setImmediate(resolve));
  }
};
