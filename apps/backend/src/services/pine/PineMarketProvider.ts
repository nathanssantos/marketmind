import type { Kline } from '@marketmind/types';
import type { IProvider, ISymbolInfo } from 'pinets';
import { mapKlineToPineTS, type PineTSKline } from './pine-klines';

const LABEL_BY_PINE_TIMEFRAME: Partial<Record<string, string>> = {
  '1': '1m',
  '3': '3m',
  '5': '5m',
  '15': '15m',
  '30': '30m',
  '45': '45m',
  '60': '1h',
  '120': '2h',
  '180': '3h',
  '240': '4h',
  'D': '1d',
  'W': '1w',
  'M': '1M',
};

const SMALLEST_PRICE_STEP = 0.01;

const labelOf = (timeframe: string): string => LABEL_BY_PINE_TIMEFRAME[timeframe] ?? timeframe;

const withoutTradeDetails = (kline: Kline): PineTSKline => ({
  ...mapKlineToPineTS(kline),
  quoteAssetVolume: 0,
  numberOfTrades: 0,
  takerBuyBaseAssetVolume: 0,
  takerBuyQuoteAssetVolume: 0,
});

export class PineMarketProvider implements IProvider {
  private readonly klinesByLabel: Map<string, PineTSKline[]>;
  readonly _configured = true;
  readonly _requiresApiKey = false;
  readonly _providerName = 'MARKETMIND';
  readonly _aggregationSubTimeframe: string | null = null;

  constructor(klinesByTimeframe: Record<string, Kline[]>) {
    this.klinesByLabel = new Map(
      Object.entries(klinesByTimeframe).map(([timeframe, klines]) => [labelOf(timeframe), klines.map(withoutTradeDetails)]),
    );
  }

  getSupportedTimeframes(): Set<string> {
    const pineTimeframes = Object.entries(LABEL_BY_PINE_TIMEFRAME)
      .flatMap(([pineTimeframe, label]) => (label !== undefined && this.klinesByLabel.has(label) ? [pineTimeframe] : []));
    return new Set([...this.klinesByLabel.keys(), ...pineTimeframes]);
  }

  getMarketData(_symbol: string, timeframe: string): Promise<PineTSKline[]> {
    const label = labelOf(timeframe);
    const klines = this.klinesByLabel.get(label);
    if (klines) return Promise.resolve(klines);

    return Promise.reject(new Error(
      `PineMarketProvider: no klines registered for timeframe='${timeframe}' (label='${label}'). `
      + `Available: [${Array.from(this.klinesByLabel.keys()).join(', ')}]. `
      + `Did the strategy declare '@requires-tf ${label}' and did the engine load the matching klines?`,
    ));
  }

  getSymbolInfo(symbol: string): Promise<ISymbolInfo> {
    return Promise.resolve({
      current_contract: '', description: symbol, isin: '', main_tickerid: symbol,
      prefix: '', root: '', ticker: symbol, tickerid: symbol,
      type: 'crypto', basecurrency: 'USDT', country: '', currency: 'USDT',
      timezone: 'Etc/UTC', employees: 0, industry: '', sector: '',
      shareholders: 0, shares_outstanding_float: 0, shares_outstanding_total: 0,
      expiration_date: 0, session: '24x7', volumetype: 'base',
      mincontract: 0, minmove: 1, mintick: SMALLEST_PRICE_STEP, pointvalue: 1, pricescale: 100,
      recommendations_buy: 0, recommendations_buy_strong: 0,
      recommendations_date: 0, recommendations_hold: 0,
      recommendations_sell: 0, recommendations_sell_strong: 0,
      recommendations_total: 0,
      target_price_average: 0, target_price_date: 0, target_price_estimates: 0,
      target_price_high: 0, target_price_low: 0, target_price_median: 0,
    });
  }

  normalizeCloseTime(closeTime: number): number {
    return closeTime;
  }

  setAggregationSubTimeframe(_timeframe: string | null): void {
    return undefined;
  }

  ensureConfigured(): void {
    return undefined;
  }

  isConfigured(): boolean {
    return true;
  }

  configure(_config: unknown): void {
    return undefined;
  }
}
