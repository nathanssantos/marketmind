import { describe, expect, it } from 'vitest';
import { assertReadOnly, buildSelect } from '../db.js';

describe('buildSelect', () => {
  it('sends every value as a parameter', () => {
    expect(buildSelect('orders', { where: { wallet_id: "w'1", status: 'open' }, since: '2026-01-01T00:00:00Z', limit: 5 })).toEqual({
      sql: 'SELECT * FROM orders WHERE wallet_id = $1 AND status = $2 AND created_at >= $3 LIMIT $4',
      values: ["w'1", 'open', new Date('2026-01-01T00:00:00Z'), 5],
    });
  });

  it('compares with null through IS NULL', () => {
    expect(buildSelect('trade_executions', { where: { closed_at: null } }).sql).toContain('WHERE closed_at IS NULL');
  });

  it('orders by the newest first unless asked otherwise', () => {
    expect(buildSelect('klines', { orderBy: 'open_time' }).sql).toContain('ORDER BY open_time DESC');
    expect(buildSelect('klines', { orderBy: 'open_time asc' }).sql).toContain('ORDER BY open_time ASC');
  });

  it.each([
    { where: { 'id = 1; DROP TABLE users; --': 1 } },
    { orderBy: 'id;DROP' },
    { since: '2026-01-01', sinceColumn: 'created_at)' },
  ])('refuses a column that is not a plain name: %j', (query) => {
    expect(() => buildSelect('users', query)).toThrow('unsafe identifier');
  });
});

describe('assertReadOnly', () => {
  it.each(['SELECT 1', 'with recent as (select 1) select * from recent', 'select updated_at from orders;'])('accepts %s', (sql) => {
    expect(() => assertReadOnly(sql)).not.toThrow();
  });

  it.each([
    'DELETE FROM orders',
    'with gone as (delete from orders returning *) select * from gone',
    'select 1; select 2',
    'explain select 1',
  ])('refuses %s', (sql) => {
    expect(() => assertReadOnly(sql)).toThrow();
  });
});
