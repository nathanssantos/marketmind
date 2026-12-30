import type { RouterInputs } from './trpc';

const EXCHANGE_READS = {
  autoTrading: [
    'getAltcoinSeasonIndex', 'getBatchFundingRates', 'getBtcDominance', 'getBtcProductionCost', 'getCapitalLimits',
    'getDynamicSymbolScores', 'getFearGreedIndex', 'getFilteredSymbolsForQuickStart', 'getLongShortRatio', 'getMvrvRatio',
    'getOpenInterest', 'getOrderBookAnalysis', 'getTopCoinsByMarketCap', 'getTopSymbols',
  ],
  fees: ['forWallet'],
  futuresTrading: [
    'getExchangeInfo', 'getFundingRate', 'getLeverageBrackets', 'getMarkPrice', 'getOpenAlgoOrders', 'getPosition', 'getPositions',
    'getSymbolLeverage',
  ],
  kline: ['list', 'searchSymbols'],
  screener: ['run', 'runPreset'],
  stocks: ['shortability'],
  ticker: ['getDaily', 'getDailyBatch'],
  trading: ['getFuturesAccountInfo', 'getSymbolFilters', 'getTickerPrices'],
  wallet: ['getPortfolio', 'testConnection'],
} satisfies { [Router in keyof RouterInputs]?: Array<keyof RouterInputs[Router]> };

const EXCHANGE_READ_PATHS: ReadonlySet<string> = new Set(
  Object.entries(EXCHANGE_READS).flatMap(([router, procedures]) => procedures.map((procedure) => `${router}.${procedure}`)),
);

export const isExchangeRead = ({ type, path }: { type: string; path: string }): boolean =>
  type === 'query' && EXCHANGE_READ_PATHS.has(path);
