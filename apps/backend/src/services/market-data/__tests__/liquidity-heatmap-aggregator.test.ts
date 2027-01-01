import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BinanceDepthStreamService } from '../../binance/binance-depth-stream';
import type { BinanceLiquidationStreamService } from '../../binance/binance-liquidation-stream';

const { storeHeatmapBuckets } = vi.hoisted(() => ({ storeHeatmapBuckets: vi.fn() }));

vi.mock('../../websocket', () => ({ getWebSocketService: () => null }));
vi.mock('../liquidity-heatmap-storage', () => ({ readHeatmapBuckets: () => Promise.resolve([]), storeHeatmapBuckets }));

import { LIQUIDITY_HEATMAP } from '../../../constants/heatmap';
import { LiquidityHeatmapAggregator } from '../liquidity-heatmap-aggregator';

const SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'];

const depthService = {
  getFullBook: () => ({ bids: new Map([[100, 5]]), asks: new Map([[101, 4]]) }),
} as Partial<BinanceDepthStreamService> as BinanceDepthStreamService;
const liquidationService = { onLiquidation: () => () => undefined } as Partial<BinanceLiquidationStreamService> as BinanceLiquidationStreamService;

describe('stopping the liquidity heatmap', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    storeHeatmapBuckets.mockReset();
    return () => vi.useRealTimers();
  });

  it('saves the open bucket of every symbol before it answers', async () => {
    const saves: (() => void)[] = [];
    storeHeatmapBuckets.mockImplementation(() => new Promise<void>((resolve) => { saves.push(resolve); }));
    const aggregator = new LiquidityHeatmapAggregator();
    aggregator.start(depthService, liquidationService, SYMBOLS);
    await vi.advanceTimersByTimeAsync(LIQUIDITY_HEATMAP.SAMPLE_INTERVAL_MS * 2);

    const stopped = vi.fn();
    const stopping = aggregator.stop().then(stopped);
    await vi.advanceTimersByTimeAsync(0);

    expect(storeHeatmapBuckets.mock.calls.map(([symbol]) => symbol as string)).toEqual(SYMBOLS);
    expect(stopped).not.toHaveBeenCalled();
    for (const finish of saves) finish();
    await stopping;
    expect(stopped).toHaveBeenCalled();
  });
});
