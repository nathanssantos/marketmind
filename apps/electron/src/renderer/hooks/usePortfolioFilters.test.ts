import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { PortfolioPosition } from '@renderer/components/Trading/portfolioTypes';
import {
  filterPositions,
  sortPositions,
  usePortfolioFilters,
} from './usePortfolioFilters';

const makePosition = (overrides: Partial<PortfolioPosition> = {}): PortfolioPosition => ({
  id: overrides.id ?? `p-${Math.random().toString(36).slice(2, 6)}`,
  symbol: 'BTCUSDT',
  side: 'LONG',
  quantity: 0.1,
  avgPrice: 50_000,
  currentPrice: 51_000,
  pnl: 100,
  pnlPercent: 2,
  openedAt: new Date('2026-04-26T10:00:00Z'),
  status: 'open',
  count: 1,
  leverage: 1,
  entryFee: 0,
  marketType: 'FUTURES',
  ...overrides,
});

describe('filterPositions', () => {
  const positions = [
    makePosition({ id: 'a', side: 'LONG', pnl: 100 }),
    makePosition({ id: 'b', side: 'SHORT', pnl: -50 }),
    makePosition({ id: 'c', side: 'LONG', pnl: -25 }),
    makePosition({ id: 'd', side: 'SHORT', pnl: 0 }),
  ];

  it('filter "all" returns every position', () => {
    expect(filterPositions(positions, 'all')).toHaveLength(4);
  });

  it('filter "long" returns only LONG positions', () => {
    const out = filterPositions(positions, 'long');
    expect(out).toHaveLength(2);
    expect(out.every((p) => p.side === 'LONG')).toBe(true);
  });

  it('filter "short" returns only SHORT positions', () => {
    const out = filterPositions(positions, 'short');
    expect(out).toHaveLength(2);
    expect(out.every((p) => p.side === 'SHORT')).toBe(true);
  });

  it('filter "profitable" returns only positions with pnl > 0 (excludes zero)', () => {
    const out = filterPositions(positions, 'profitable');
    expect(out).toHaveLength(1);
    expect(out[0]?.id).toBe('a');
  });

  it('filter "losing" returns only positions with pnl < 0 (excludes zero)', () => {
    const out = filterPositions(positions, 'losing');
    expect(out).toHaveLength(2);
    expect(out.map((p) => p.id).sort()).toEqual(['b', 'c']);
  });
});

describe('sortPositions', () => {
  const positions = [
    makePosition({ id: 'a', symbol: 'BTCUSDT', pnl: 50, openedAt: new Date('2026-04-26T08:00:00Z'), avgPrice: 50_000, quantity: 1 }),
    makePosition({ id: 'b', symbol: 'AAVEUSDT', pnl: 200, openedAt: new Date('2026-04-26T10:00:00Z'), avgPrice: 100, quantity: 5 }),
    makePosition({ id: 'c', symbol: 'XRPUSDT', pnl: -100, openedAt: new Date('2026-04-26T09:00:00Z'), avgPrice: 0.5, quantity: 1000 }),
  ];

  it('newest puts the most recently opened first', () => {
    const ids = sortPositions(positions, 'newest').map((p) => p.id);
    expect(ids).toEqual(['b', 'c', 'a']);
  });

  it('oldest puts the earliest opened first', () => {
    const ids = sortPositions(positions, 'oldest').map((p) => p.id);
    expect(ids).toEqual(['a', 'c', 'b']);
  });

  it('symbol-asc orders alphabetically by symbol', () => {
    const ids = sortPositions(positions, 'symbol-asc').map((p) => p.symbol);
    expect(ids).toEqual(['AAVEUSDT', 'BTCUSDT', 'XRPUSDT']);
  });

  it('symbol-desc orders reverse alphabetically', () => {
    const ids = sortPositions(positions, 'symbol-desc').map((p) => p.symbol);
    expect(ids).toEqual(['XRPUSDT', 'BTCUSDT', 'AAVEUSDT']);
  });

  it('pnl-desc orders by PnL descending', () => {
    const pnls = sortPositions(positions, 'pnl-desc').map((p) => p.pnl);
    expect(pnls).toEqual([200, 50, -100]);
  });

  it('pnl-asc orders by PnL ascending', () => {
    const pnls = sortPositions(positions, 'pnl-asc').map((p) => p.pnl);
    expect(pnls).toEqual([-100, 50, 200]);
  });

  it('exposure-desc orders by avgPrice × quantity (notional) descending', () => {
    const ids = sortPositions(positions, 'exposure-desc').map((p) => p.id);
    expect(ids[0]).toBe('a');
  });

  it('does not mutate the input array', () => {
    const original = [...positions];
    sortPositions(positions, 'pnl-desc');
    expect(positions).toEqual(original);
  });
});

describe('usePortfolioFilters hook', () => {
  it('filters first and then sorts', () => {
    const positions = [
      makePosition({ symbol: 'A', pnl: -5 }),
      makePosition({ symbol: 'B', pnl: 10 }),
      makePosition({ symbol: 'C', pnl: -20 }),
    ];
    const { result } = renderHook(() => usePortfolioFilters(positions, 'losing', 'pnl-asc'));
    expect(result.current.map(({ symbol }) => symbol)).toEqual(['C', 'A']);
  });
});
