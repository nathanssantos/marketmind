import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MarketType, PositionSide } from '@marketmind/types';

const { sizing } = vi.hoisted(() => ({ sizing: { order: '1', holding: '1' } }));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@renderer/hooks/useToast', () => ({ useToast: () => ({ warning: vi.fn(), error: vi.fn() }) }));
vi.mock('@renderer/hooks/useOrderQuantity', () => ({
  useOrderQuantity: () => ({ getQuantity: () => sizing.order, getShareOfHolding: () => sizing.holding, stepSize: 0.001, isReady: true, notReadyReason: null }),
}));

import type { ClosableEntry } from '@renderer/components/Trading/entriesClosedTogether';
import { useChartEntryActions } from '../useChartEntryActions';

const SYMBOL = 'BTCUSDT';
const PRICE = 100;

const addBackendOrder = vi.fn(async () => ({ orderId: '1', status: 'NEW', walletId: 'wallet', openExecutions: [] }));

const openTrade = (side: PositionSide, quantity: string): ClosableEntry =>
  ({ id: `${side}-${quantity}`, symbol: SYMBOL, side, quantity, status: 'open' }) as ClosableEntry;

const openChart = (held: ClosableEntry[], marketType: MarketType = 'FUTURES') =>
  renderHook(() => useChartEntryActions({
    symbol: SYMBOL,
    marketType,
    manager: null,
    backendWalletId: 'wallet',
    backendExecutions: held,
    allExecutions: [],
    setOptimisticExecutions: vi.fn(),
    orderLoadingMapRef: { current: new Map() },
    latestKlinesPriceRef: { current: PRICE },
    flash: vi.fn(),
    addBackendOrder: addBackendOrder as never,
  })).result.current;

describe('a chart order against the open position', () => {
  beforeEach(() => {
    addBackendOrder.mockClear();
    Object.assign(sizing, { order: '3.000', holding: '1.000' });
  });

  it.each([
    { entry: 'sale', held: 'LONG' as const, side: 'SELL' },
    { entry: 'purchase', held: 'SHORT' as const, side: 'BUY' },
  ])('lets a futures $entry bigger than the $held position reverse it', async ({ held, side }) => {
    const chart = openChart([openTrade(held, '1')]);

    await act(() => (side === 'SELL' ? chart.handleShortEntry(PRICE) : chart.handleLongEntry(PRICE)));

    expect(addBackendOrder).toHaveBeenCalledWith(expect.objectContaining({ side, quantity: '3.000' }));
    expect(addBackendOrder).not.toHaveBeenCalledWith(expect.objectContaining({ reduceOnly: true }));
  });

  it('never sells more than the coins held on spot', async () => {
    const chart = openChart([openTrade('LONG', '1')], 'SPOT');

    await act(() => chart.handleShortEntry(PRICE));

    expect(addBackendOrder).toHaveBeenCalledWith(expect.objectContaining({ side: 'SELL', quantity: '1.000', reduceOnly: true }));
  });

  it('sends the whole position when the size is within one step of it', async () => {
    const chart = openChart([openTrade('LONG', '1.5'), openTrade('LONG', '1.501')]);

    await act(() => chart.handleShortEntry(PRICE));

    expect(addBackendOrder).toHaveBeenCalledWith(expect.objectContaining({ quantity: '3.001' }));
  });

  it.each([
    { type: 'short' as const, held: openTrade('LONG', '5'), label: 'chart.entryPreview.reducesLong' },
    { type: 'long' as const, held: openTrade('SHORT', '5'), label: 'chart.entryPreview.reducesShort' },
    { type: 'short' as const, held: openTrade('LONG', '3'), label: 'chart.quickTrade.effectLabel.CLOSE' },
    { type: 'short' as const, held: openTrade('LONG', '1'), label: 'chart.quickTrade.effectLabel.REVERSE' },
    { type: 'long' as const, held: openTrade('SHORT', '1'), label: 'chart.quickTrade.effectLabel.REVERSE' },
    { type: 'long' as const, held: openTrade('LONG', '1'), label: null },
  ])('announces $label before a $type click with $held.quantity $held.side open', ({ type, held, label }) => {
    expect(openChart([held]).describeEntry({ type, price: PRICE })).toBe(label);
  });
});
