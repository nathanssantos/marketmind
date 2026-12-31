import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { TIME_MS } from '@marketmind/types';
import { describe, expect, it, vi } from 'vitest';

const { where } = vi.hoisted(() => ({ where: vi.fn<(condition: SQL) => Promise<void>>() }));

vi.mock('../../../db', () => ({ db: { delete: () => ({ where }) } }));

import { IndicatorHistoryService } from '../indicator-history';

const KEPT_DAYS = 90;

describe('pruning the indicator history', () => {
  it('deletes only the values older than ninety days', async () => {
    vi.setSystemTime(new Date('2026-06-01T00:00:00Z'));
    where.mockResolvedValue();
    await new IndicatorHistoryService().pruneOldValues();

    const [condition] = where.mock.calls[0] ?? [];
    if (!condition) throw new Error('nothing was deleted');
    const { sql, params } = new PgDialect().sqlToQuery(condition);
    expect(sql).toBe('"indicator_history"."recorded_at" < $1');
    expect(new Date(String(params[0])).getTime()).toBe(Date.now() - KEPT_DAYS * TIME_MS.DAY);
    vi.useRealTimers();
  });

  it('does not stop the snapshot when the database refuses', async () => {
    where.mockRejectedValue(new Error('down'));
    await expect(new IndicatorHistoryService().pruneOldValues()).resolves.toBeUndefined();
  });
});
