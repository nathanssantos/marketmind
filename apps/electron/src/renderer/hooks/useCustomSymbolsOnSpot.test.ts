import { ROOMS, type KlineUpdatePayload } from '@marketmind/types';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { customList, searchSymbols, stream, bus } = vi.hoisted(() => {
  const mutation = { mutate: () => {}, isPending: false };
  return {
    customList: { data: undefined as Array<{ symbol: string }> | undefined },
    searchSymbols: { fetch: vi.fn() },
    stream: mutation,
    bus: { rooms: new Set<string>(), listeners: new Set<(payload: unknown) => void>() },
  };
});

vi.unmock('../store/preferencesStore');

vi.mock('../services/trpc', () => ({ trpc: { preferences: { bulkSet: { mutate: async () => {} } } } }));

vi.mock('./useBackendCustomSymbols', () => ({ useBackendCustomSymbols: () => ({ customSymbols: customList }) }));

vi.mock('../utils/trpc', () => {
  const utils = { kline: { searchSymbols } };
  return {
    trpc: {
      useUtils: () => utils,
      kline: {
        subscribe: { useMutation: () => stream },
        unsubscribe: { useMutation: () => stream },
        subscribeStream: { useMutation: () => stream },
        unsubscribeStream: { useMutation: () => stream },
        backfill: { useMutation: () => stream },
      },
    },
  };
});

vi.mock('../services/socketBus', () => ({
  socketBus: {
    emit: vi.fn(),
    subscribeRoom: ({ dedupKey }: { dedupKey: string }) => {
      bus.rooms.add(dedupKey);
      return () => bus.rooms.delete(dedupKey);
    },
    on: (_event: string, listener: (payload: unknown) => void) => {
      bus.listeners.add(listener);
      return () => bus.listeners.delete(listener);
    },
  },
}));

import { useLayoutStore } from '../store/layoutStore';
import { usePreferencesStore } from '../store/preferencesStore';
import { useKlineStream } from './useKlineStream';
import { useCustomSymbolsOnSpot } from './useCustomSymbolsOnSpot';

const INDEX = 'POLITIFI';
const INDEX_ROW = { symbol: INDEX, baseAsset: INDEX, quoteAsset: 'INDEX', displayName: 'PolitiFi', isCustom: true };
const listed = (symbol: string) => ({ symbol, baseAsset: symbol, quoteAsset: 'USDT', displayName: symbol });

const tabOn = (symbol: string, marketType: 'SPOT' | 'FUTURES', id = symbol) => ({ id, symbol, marketType, order: 0 });
const openTabs = (...symbolTabs: ReturnType<typeof tabOn>[]) =>
  useLayoutStore.setState({ symbolTabs, activeSymbolTabId: symbolTabs[0]!.id });
const markets = () => useLayoutStore.getState().symbolTabs.map((tab) => tab.marketType);
const settle = () => act(async () => { await new Promise((resolve) => setImmediate(resolve)); });

const emitAsTheBackendDoes = (kline: Partial<KlineUpdatePayload>) => {
  if (!bus.rooms.has(ROOMS.klines(kline.symbol!, kline.interval!, kline.marketType))) return;
  for (const listener of bus.listeners) listener(kline);
};

const openChart = () => {
  const onCandle = vi.fn();
  const view = renderHook(() => {
    useCustomSymbolsOnSpot();
    const tab = useLayoutStore((s) => s.getActiveTab())!;
    useKlineStream({ symbol: tab.symbol, interval: '1h', onKlineUpdate: onCandle, enabled: true, marketType: tab.marketType });
  });
  return { ...view, onCandle };
};

describe('useCustomSymbolsOnSpot', () => {
  beforeEach(() => {
    bus.rooms.clear();
    bus.listeners.clear();
    customList.data = [{ symbol: INDEX }];
    searchSymbols.fetch.mockReset().mockResolvedValue([INDEX_ROW]);
    usePreferencesStore.setState({ chart: {} });
  });

  it('gives a layout saved on futures the live candles of its custom symbol', async () => {
    openTabs(tabOn(INDEX, 'FUTURES'));
    const { onCandle } = openChart();
    await settle();

    const candle = { symbol: INDEX, interval: '1h', marketType: 'SPOT', close: '101' } as const;
    emitAsTheBackendDoes(candle);

    expect(onCandle).toHaveBeenCalledWith(candle);
  });

  it('moves every tab of the custom symbol, whatever its position', async () => {
    openTabs(tabOn('BTCUSDT', 'FUTURES'), tabOn(INDEX, 'FUTURES', 'a'), tabOn(INDEX, 'FUTURES', 'b'));
    openChart();
    await settle();

    expect(markets()).toEqual(['FUTURES', 'SPOT', 'SPOT']);
  });

  it('moves the saved chart symbol too', async () => {
    openTabs(tabOn('BTCUSDT', 'FUTURES'));
    usePreferencesStore.setState({ chart: { symbol: INDEX, marketType: 'FUTURES' } });
    openChart();
    await settle();

    expect(usePreferencesStore.getState().chart['marketType']).toBe('SPOT');
    expect(markets()).toEqual(['FUTURES']);
  });

  it('puts a custom symbol back when it is switched to futures', async () => {
    openTabs(tabOn(INDEX, 'SPOT'));
    openChart();
    await settle();

    act(() => useLayoutStore.getState().updateTabSymbol(INDEX, INDEX, 'FUTURES'));
    await settle();

    expect(markets()).toEqual(['SPOT']);
  });

  it('waits for a custom list that arrives late', async () => {
    customList.data = undefined;
    openTabs(tabOn('BTCUSDT', 'FUTURES'), tabOn(INDEX, 'FUTURES'));
    const { rerender } = openChart();
    await settle();
    expect(markets()).toEqual(['FUTURES', 'FUTURES']);

    customList.data = [{ symbol: INDEX }];
    rerender();
    await settle();

    expect(markets()).toEqual(['FUTURES', 'SPOT']);
  });

  it.each([
    ['empty', []],
    ['late or failed', undefined],
    ['loaded', [{ symbol: INDEX }]],
  ])('never touches or looks up a normal symbol when the custom list is %s', async (_, data) => {
    customList.data = data;
    openTabs(tabOn('BTCUSDT', 'FUTURES'), tabOn('ETHUSDT', 'SPOT'));
    usePreferencesStore.setState({ chart: { symbol: 'BTCUSDT', marketType: 'FUTURES' } });
    const before = useLayoutStore.getState().symbolTabs;
    openChart();
    await settle();

    expect(useLayoutStore.getState().symbolTabs).toBe(before);
    expect(usePreferencesStore.getState().chart['marketType']).toBe('FUTURES');
    expect(searchSymbols.fetch).not.toHaveBeenCalled();
  });

  it('keeps the market of a real futures symbol that shares its name with a custom one', async () => {
    customList.data = [{ symbol: 'BTCUSDT' }];
    searchSymbols.fetch.mockResolvedValue([{ ...INDEX_ROW, symbol: 'BTCUSDT' }, listed('BTCUSDT')]);
    openTabs(tabOn('BTCUSDT', 'FUTURES'));
    usePreferencesStore.setState({ chart: { symbol: 'BTCUSDT', marketType: 'FUTURES' } });
    openChart();
    await settle();

    expect(searchSymbols.fetch).toHaveBeenCalled();
    expect(markets()).toEqual(['FUTURES']);
    expect(usePreferencesStore.getState().chart['marketType']).toBe('FUTURES');
  });

  it('keeps the market when the exchange listing cannot be read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    searchSymbols.fetch.mockRejectedValue(new Error('offline'));
    openTabs(tabOn(INDEX, 'FUTURES'));
    openChart();
    await settle();

    expect(markets()).toEqual(['FUTURES']);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('does not move a tab that got another symbol while the listing was read', async () => {
    let answer: (rows: unknown[]) => void = () => {};
    searchSymbols.fetch.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    openTabs(tabOn(INDEX, 'FUTURES'));
    openChart();
    act(() => useLayoutStore.getState().updateTabSymbol(INDEX, 'BTCUSDT', 'FUTURES'));
    answer([INDEX_ROW]);
    await settle();

    expect(useLayoutStore.getState().symbolTabs[0]).toMatchObject({ symbol: 'BTCUSDT', marketType: 'FUTURES' });
  });
});
