import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { renderHook } from '@testing-library/react';
import type { MouseEvent } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BackendExecution } from '../../orderLineTypes';
import { useChartPlacementHandlers } from '../useChartPlacementHandlers';

const WALLET_ID = 'wallet-1';
const SYMBOL = 'BTCUSDT';
const PRICE_AT_THE_TOP = 200;

const updateTrailingConfig = vi.fn();
const warning = vi.fn();
const endPlacement = vi.fn();

const longEntry: BackendExecution = {
  id: 'long-1',
  symbol: SYMBOL,
  side: 'LONG',
  entryPrice: '100',
  quantity: '1',
  stopLoss: '95',
  takeProfit: null,
  status: 'open',
  setupType: null,
};
const addedLongEntry: BackendExecution = { ...longEntry, id: 'long-2', entryPrice: '110', quantity: '3' };
const shortEntry: BackendExecution = { ...longEntry, id: 'short-1', side: 'SHORT', stopLoss: '105' };

const clickAtPrice = (price: number, allExecutions: BackendExecution[]): void => {
  const manager = { yToPrice: (y: number) => PRICE_AT_THE_TOP - y } as unknown as CanvasManager;
  const { result } = renderHook(() =>
    useChartPlacementHandlers({
      manager,
      canvasRef: { current: document.createElement('canvas') },
      allExecutions,
      backendWalletId: WALLET_ID,
      symbol: SYMBOL,
      slTpPlacement: { active: false, type: null, executionId: null, activate: vi.fn(), deactivate: vi.fn(), updatePreviewPrice: vi.fn() },
      tsPlacementActive: true,
      tsPlacementDeactivate: endPlacement,
      tsPlacementSetPreview: vi.fn(),
      cursorManager: { setCursor: vi.fn(), getCursor: vi.fn() } as never,
      getSlTpButtonAtPosition: () => null,
      applyOptimistic: vi.fn(),
      orderLoadingMapRef: { current: new Map() },
      handleUpdateOrder: vi.fn(),
      updateTsConfig: { mutate: updateTrailingConfig },
      warning,
      handleCanvasMouseMove: vi.fn(),
      handleCanvasMouseDown: vi.fn(),
    }),
  );
  result.current.handleCanvasMouseDownWrapped({
    clientX: 0,
    clientY: PRICE_AT_THE_TOP - price,
    preventDefault: vi.fn(),
  } as unknown as MouseEvent<HTMLCanvasElement>);
};

describe('a click on the chart that places the trailing stop', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('sends the clicked price for the LONG side, and no ratio of the average entry', () => {
    clickAtPrice(118.5, [longEntry, addedLongEntry]);

    expect(updateTrailingConfig).toHaveBeenCalledTimes(1);
    expect(updateTrailingConfig).toHaveBeenCalledWith({
      walletId: WALLET_ID,
      symbol: SYMBOL,
      useIndividualConfig: true,
      trailingStopEnabled: true,
      trailingActivationPriceLong: '118.5',
      trailingActivationModeLong: 'manual',
    });
    expect(endPlacement).toHaveBeenCalledTimes(1);
  });

  it('sends the clicked price for the SHORT side', () => {
    clickAtPrice(81.25, [shortEntry]);

    expect(updateTrailingConfig).toHaveBeenCalledWith({
      walletId: WALLET_ID,
      symbol: SYMBOL,
      useIndividualConfig: true,
      trailingStopEnabled: true,
      trailingActivationPriceShort: '81.25',
      trailingActivationModeShort: 'manual',
    });
  });

  it.each([
    { side: 'LONG', entry: longEntry, price: 98, field: 'trailingActivationPriceLong' },
    { side: 'SHORT', entry: shortEntry, price: 103, field: 'trailingActivationPriceShort' },
  ])('sends the clicked price of a $side also from the losing side of the entry', ({ entry, price, field }) => {
    clickAtPrice(price, [entry]);

    expect(updateTrailingConfig).toHaveBeenCalledWith(expect.objectContaining({ [field]: String(price) }));
  });

  it('warns and sends nothing when no position is open', () => {
    clickAtPrice(118.5, []);

    expect(updateTrailingConfig).not.toHaveBeenCalled();
    expect(warning).toHaveBeenCalledTimes(1);
  });
});
