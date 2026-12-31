import { serializeError } from '../utils/errors';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { env } from '../env';
import { logger } from '../logging/logger';
import * as schema from './schema';

const { Pool } = pg;

export type DatabaseType = ReturnType<typeof drizzle<typeof schema>>;

let pool: pg.Pool | null = null;
let dbInstance: DatabaseType | null = null;

const getPool = (): pg.Pool => {
  if (!pool) {
    pool = new Pool({
      connectionString: env.DATABASE_URL,
      max: 10,
      min: 2,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
      allowExitOnIdle: true,
    });

    pool.on('error', (err) => {
      logger.error({ error: serializeError(err) }, 'Unexpected error on idle DB client');
    });
  }
  return pool;
};

const createDb = (): DatabaseType => {
  dbInstance ??= drizzle(getPool(), { schema, logger: false });
  return dbInstance;
};

export const db: DatabaseType = new Proxy<Partial<DatabaseType>>({}, {
  get(_, prop) {
    const value: unknown = Reflect.get(dbInstance ?? createDb(), prop);
    return value;
  },
}) as DatabaseType;

export const setTestDatabase = (testDb: DatabaseType): void => {
  dbInstance = testDb;
};

export const resetDatabase = (): void => {
  dbInstance = null;
};
