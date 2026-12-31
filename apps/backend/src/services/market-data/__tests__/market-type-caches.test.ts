import type { MarketType } from '@marketmind/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { readCoinGecko, get24hrTickerData } = vi.hoisted(() => ({ readCoinGecko: vi.fn(), get24hrTickerData: vi.fn() }));

const LISTED: Record<MarketType, string[]> = {
  SPOT: ['BTCUSDT', 'SPOTUSDT'],
  FUTURES: ['BTCUSDT', 'PERPUSDT'],
};

vi.mock('../coingecko', () => ({ readCoinGecko }));
vi.mock('../../binance/binance-exchange-info', () => ({
  getAvailableSymbols: (marketType: MarketType) => Promise.resolve(LISTED[marketType]),
  get24hrTickerData,
}));

import { getAltcoinSeasonIndexService } from '../altcoin-season-index';
import { getMarketCapDataService } from '../market-cap-data';

const symbolsOf = async (marketType: MarketType): Promise<string[]> =>
  (await getMarketCapDataService().getTopCoinsByMarketCap(10, marketType)).map(({ binanceSymbol }) => binanceSymbol);

describe('market data of spot and futures asked one after the other', () => {
  beforeEach(() => {
    readCoinGecko.mockResolvedValue(['btc', 'spot', 'perp'].map((symbol, index) => ({ id: `coin-${symbol}`, symbol, name: symbol, market_cap_rank: index + 1 })));
    get24hrTickerData.mockImplementation((symbols: string[]) =>
      Promise.resolve(new Map(symbols.map((symbol) => [symbol, { priceChangePercent: symbol === 'SPOTUSDT' ? 5 : 0 }]))));
  });

  it('lists the coins of each market from one CoinGecko request', async () => {
    expect(await symbolsOf('FUTURES')).toEqual(['BTCUSDT', 'PERPUSDT']);
    expect(await symbolsOf('SPOT')).toEqual(['BTCUSDT', 'SPOTUSDT']);
    expect(readCoinGecko).toHaveBeenCalledTimes(1);
  });

  it('keeps one altcoin season index for each market', async () => {
    const service = getAltcoinSeasonIndexService();
    expect((await service.getAltcoinSeasonIndex({ marketType: 'FUTURES' })).altSeasonIndex).toBe(0);
    expect((await service.getAltcoinSeasonIndex({ marketType: 'SPOT' })).altSeasonIndex).toBe(100);
  });
});
