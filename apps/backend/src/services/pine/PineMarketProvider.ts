import type { Kline } from '@marketmind/types';

const PINE_TF_TO_LABEL: Record<string, string> = {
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
  '1m': '1m',
  '3m': '3m',
  '5m': '5m',
  '15m': '15m',
  '30m': '30m',
  '45m': '45m',
  '1h': '1h',
  '2h': '2h',
  '3h': '3h',
  '4h': '4h',
  '1d': '1d',
  '1w': '1w',
};

interface PineMarketKline {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  openTime: number;
  closeTime: number;
  quoteAssetVolume: number;
  numberOfTrades: number;
  takerBuyBaseAssetVolume: number;
  takerBuyQuoteAssetVolume: number;
  ignore: number;
}

const mapKline = (k: Kline): PineMarketKline => ({
  open: typeof k.open === 'number' ? k.open : parseFloat(String(k.open)),
  high: typeof k.high === 'number' ? k.high : parseFloat(String(k.high)),
  low: typeof k.low === 'number' ? k.low : parseFloat(String(k.low)),
  close: typeof k.close === 'number' ? k.close : parseFloat(String(k.close)),
  volume: typeof k.volume === 'number' ? k.volume : parseFloat(String(k.volume)),
  openTime: typeof k.openTime === 'number' ? k.openTime : new Date(k.openTime).getTime(),
  closeTime: typeof k.closeTime === 'number' ? k.closeTime : new Date(k.closeTime).getTime(),
  quoteAssetVolume: 0,
  numberOfTrades: 0,
  takerBuyBaseAssetVolume: 0,
  takerBuyQuoteAssetVolume: 0,
  ignore: 0,
});

export class PineMarketProvider {
  private klinesByLabel = new Map<string, PineMarketKline[]>();
  readonly _configured = true;
  readonly _requiresApiKey = false;
  readonly _providerName = 'MARKETMIND';
  readonly _aggregationSubTimeframe: string | null = null;

  constructor(klinesByLabel: Record<string, Kline[]>) {
    for (const [label, klines] of Object.entries(klinesByLabel)) {
      const normalized = PINE_TF_TO_LABEL[label] ?? label;
      this.klinesByLabel.set(normalized, klines.map(mapKline));
    }
  }

  getSupportedTimeframes(): Set<string> {
    const out = new Set<string>();
    for (const label of this.klinesByLabel.keys()) {
      out.add(label);
      for (const [pineForm, ourLabel] of Object.entries(PINE_TF_TO_LABEL)) {
        if (ourLabel === label) out.add(pineForm);
      }
    }
    return out;
  }

  async getMarketData(
    _symbol: string,
    timeframe: string,
    _limit?: number,
    _sDate?: number,
    _eDate?: number,
  ): Promise<PineMarketKline[]> {
    const label = PINE_TF_TO_LABEL[timeframe] ?? timeframe;
    const klines = this.klinesByLabel.get(label);
    if (!klines) {
      throw new Error(
        `PineMarketProvider: no klines registered for timeframe='${timeframe}' (label='${label}'). `
        + `Available: [${Array.from(this.klinesByLabel.keys()).join(', ')}]. `
        + `Did the strategy declare '@requires-tf ${label}' and did the engine load the matching klines?`,
      );
    }
    return klines;
  }

  async getSymbolInfo(symbol: string): Promise<{
    current_contract: string;
    description: string;
    isin: string;
    main_tickerid: string;
    prefix: string;
    root: string;
    ticker: string;
    tickerid: string;
    type: string;
    basecurrency: string;
    country: string;
    currency: string;
    timezone: string;
    employees: number;
    industry: string;
    sector: string;
    shareholders: number;
    shares_outstanding_float: number;
    shares_outstanding_total: number;
    expiration_date: number;
    session: string;
    volumetype: string;
    mincontract: number;
    minmove: number;
    mintick: number;
    pointvalue: number;
    pricescale: number;
    recommendations_buy: number;
    recommendations_buy_strong: number;
    recommendations_date: number;
    recommendations_hold: number;
    recommendations_sell: number;
    recommendations_sell_strong: number;
    recommendations_total: number;
    target_price_average: number;
    target_price_date: number;
    target_price_estimates: number;
    target_price_high: number;
    target_price_low: number;
    target_price_median: number;
  }> {
    return {
      current_contract: '', description: symbol, isin: '', main_tickerid: symbol,
      prefix: '', root: '', ticker: symbol, tickerid: symbol,
      type: 'crypto', basecurrency: 'USDT', country: '', currency: 'USDT',
      timezone: 'Etc/UTC', employees: 0, industry: '', sector: '',
      shareholders: 0, shares_outstanding_float: 0, shares_outstanding_total: 0,
      expiration_date: 0, session: '24x7', volumetype: 'base',
      mincontract: 0, minmove: 1, mintick: 0.01, pointvalue: 1, pricescale: 100,
      recommendations_buy: 0, recommendations_buy_strong: 0,
      recommendations_date: 0, recommendations_hold: 0,
      recommendations_sell: 0, recommendations_sell_strong: 0,
      recommendations_total: 0,
      target_price_average: 0, target_price_date: 0, target_price_estimates: 0,
      target_price_high: 0, target_price_low: 0, target_price_median: 0,
    };
  }

  normalizeCloseTime(closeTime: number): number {
    return closeTime;
  }

  setAggregationSubTimeframe(_tf: string | null): void {
  }

  ensureConfigured(): void {
  }

  isConfigured(): boolean {
    return true;
  }

  configure(_config: unknown): void {
  }
}
