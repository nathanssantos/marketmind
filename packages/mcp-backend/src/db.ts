import pg from 'pg';

const POOL_SIZE = 4;
const STATEMENT_TIMEOUT_MS = 15_000;

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL ?? process.env.MM_MCP_DATABASE_URL,
  max: POOL_SIZE,
  application_name: 'mcp-backend',
  statement_timeout: STATEMENT_TIMEOUT_MS,
  options: '-c default_transaction_read_only=on',
});

export const DEFAULT_ROWS = 100;
export const MOST_ROWS = 1_000;

export const READABLE_TABLES = {
  wallets: 'wallets',
  executions: 'trade_executions',
  orders: 'orders',
  klines: 'klines',
  users: 'users',
  sessions: 'sessions',
  watchers: 'active_watchers',
  setups: 'setup_detections',
  autoTradingConfig: 'auto_trading_config',
} as const;

type ReadableTable = (typeof READABLE_TABLES)[keyof typeof READABLE_TABLES];

export interface TableQuery {
  where?: Record<string, string | number | boolean | null>;
  since?: string;
  sinceColumn?: string;
  limit?: number;
  orderBy?: string;
}

export interface Rows {
  rows: Record<string, unknown>[];
  count: number;
}

const COLUMN_NAME = /^[a-z_]\w*$/i;

const columnName = (name: string): string => {
  if (!COLUMN_NAME.test(name)) throw new Error(`unsafe identifier: ${name}`);
  return name;
};

const orderClause = (orderBy: string | undefined): string => {
  if (!orderBy) return '';
  const [column = '', direction = ''] = orderBy.trim().split(/\s+/);
  return `ORDER BY ${columnName(column)} ${direction.toLowerCase() === 'asc' ? 'ASC' : 'DESC'}`;
};

export const buildSelect = (
  table: ReadableTable,
  { where = {}, since, sinceColumn = 'created_at', limit = DEFAULT_ROWS, orderBy }: TableQuery,
): { sql: string; values: unknown[] } => {
  const values: unknown[] = [];
  const placeholder = (value: unknown): string => `$${String(values.push(value))}`;

  const conditions = Object.entries(where).map(([column, value]) =>
    value === null ? `${columnName(column)} IS NULL` : `${columnName(column)} = ${placeholder(value)}`,
  );
  if (since) conditions.push(`${columnName(sinceColumn)} >= ${placeholder(new Date(since))}`);

  const clauses = [
    `SELECT * FROM ${table}`,
    conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '',
    orderClause(orderBy),
    `LIMIT ${placeholder(limit)}`,
  ];
  return { sql: clauses.filter(Boolean).join(' '), values };
};

const read = async (sql: string, values: unknown[] = []): Promise<Rows> => {
  const { rows } = await pool.query<Record<string, unknown>>(sql, values);
  return { rows, count: rows.length };
};

export const queryTable = (table: ReadableTable, query: TableQuery): Promise<Rows> => {
  const { sql, values } = buildSelect(table, query);
  return read(sql, values);
};

const READ_STATEMENT = /^(?:select|with)\b/i;
const WRITE_KEYWORD = /\b(?:insert|update|delete|drop|truncate|alter|grant|revoke|create|copy|vacuum|set|discard|listen|notify)\b/i;
const SECOND_STATEMENT = /;\s*\w/;

export const assertReadOnly = (sql: string): void => {
  if (!READ_STATEMENT.test(sql)) throw new Error('only SELECT/CTE statements are allowed');
  const keyword = WRITE_KEYWORD.exec(sql)?.[0];
  if (keyword) throw new Error(`forbidden token in SQL: ${keyword}`);
  if (SECOND_STATEMENT.test(sql)) throw new Error('only one statement is allowed');
};

export const runReadOnly = async (sql: string): Promise<Rows> => {
  const statement = sql.trim();
  assertReadOnly(statement);
  return read(statement);
};

export const isDatabaseReachable = async (): Promise<boolean> => {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
};

export const closePool = (): Promise<void> => pool.end();
