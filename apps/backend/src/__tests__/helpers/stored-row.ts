import { getTableColumns, is, SQL } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';

const DATABASE_TIME = new Date(0);

const valueWhenOmitted = (stored: unknown): unknown => {
  if (stored === undefined) return null;
  return is(stored, SQL) ? DATABASE_TIME : stored;
};

export const storedRow = <Table extends PgTable>(table: Table, values: Partial<Table['$inferSelect']>): Table['$inferSelect'] => ({
  ...Object.fromEntries(Object.entries(getTableColumns(table)).map(([name, column]) => [name, valueWhenOmitted(column.default)])),
  ...values,
});
