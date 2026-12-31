import type { TimeInterval, Kline } from '@marketmind/types';
import { and, asc, eq, gte, lte } from 'drizzle-orm';
import { db } from '../db';
import { klines as klinesTable } from '../db/schema';
import {
  createTrailingStopSimulator,
  type BacktestTradeSetup,
  type createGranularPriceIndex,
  type createSafeLogger,
  type DirectionalTrailingConfig,
  type TrailingSimulationResult,
} from '../services/backtesting/trailing-stop-backtest';
import { backfillHistoricalKlines } from '../services/binance/binance-historical';
import { mapDbKlineToApi } from '../utils/kline-mapper';

type TrialLogger = ReturnType<typeof createSafeLogger>;

export interface TrailingTrialConfig {
  symbol: string;
  mainInterval: TimeInterval;
  granularInterval: TimeInterval;
  startDate: string;
  endDate: string;
  marketType: 'FUTURES';
  initialCapital: number;
  capitalPerTrade: number;
  leverage: number;
}

export interface TrialPeriod {
  start: Date;
  end: Date;
}

export interface TrialTradePlan {
  minKlines: number;
  barsBetweenTrades: number;
  barsLeftAtTheEnd: number;
  maxBarsInTrade: number;
}

export interface TrialSummary {
  results: TrailingSimulationResult[];
  wins: number;
  losses: number;
  winRate: number;
  totalPnl: number;
  avgPnl: number;
  trailingActivations: number;
}

export const TRAILING_TRIAL_DEFAULTS: Omit<TrailingTrialConfig, 'startDate' | 'endDate'> = {
  symbol: 'BTCUSDT',
  mainInterval: '2h',
  granularInterval: '5m',
  marketType: 'FUTURES',
  initialCapital: 1000,
  capitalPerTrade: 1.0,
  leverage: 5,
};

type TrialDates = Pick<TrailingTrialConfig, 'startDate' | 'endDate'>;

export const trialOptions = ({ startDate, endDate }: TrialDates) => ({
  symbol: { type: 'string', default: TRAILING_TRIAL_DEFAULTS.symbol },
  start: { type: 'string', default: startDate },
  end: { type: 'string', default: endDate },
  verbose: { type: 'boolean', default: false },
  help: { type: 'boolean', short: 'h', default: false },
} as const);

export const trialConfigOf = ({ symbol, start, end }: Record<'symbol' | 'start' | 'end', string>): TrailingTrialConfig =>
  ({ ...TRAILING_TRIAL_DEFAULTS, symbol, startDate: start, endDate: end });

const ATR_PERIOD = 14;
const STOP_LOSS_ATRS = 2;
const TAKE_PROFIT_ATRS = 4;

export const wholeDaysPeriod = ({ startDate, endDate }: TrailingTrialConfig): TrialPeriod => {
  const end = new Date(endDate);
  end.setHours(23, 59, 59, 999);
  return { start: new Date(startDate), end };
};

export const loadStoredKlines = async (
  { symbol, marketType }: TrailingTrialConfig,
  interval: TimeInterval,
  { start, end }: TrialPeriod,
): Promise<Kline[]> => {
  const rows = await db.query.klines.findMany({
    where: and(
      eq(klinesTable.symbol, symbol),
      eq(klinesTable.interval, interval),
      eq(klinesTable.marketType, marketType),
      gte(klinesTable.openTime, start),
      lte(klinesTable.openTime, end),
    ),
    orderBy: [asc(klinesTable.openTime)],
  });
  return rows.map(mapDbKlineToApi);
};

export const downloadKlines = async (
  { symbol, marketType }: TrailingTrialConfig,
  interval: TimeInterval,
  { start, end }: TrialPeriod,
  logger: TrialLogger,
): Promise<void> => {
  const downloaded = await backfillHistoricalKlines(symbol, interval, start, end, marketType);
  logger.info(`Downloaded ${downloaded} ${interval} klines`);
};

export const requireKlines = (
  klines: Kline[],
  { interval, minimum, hint = '' }: { interval: TimeInterval; minimum: number; hint?: string },
  logger: TrialLogger,
): void => {
  if (klines.length >= minimum) return;
  logger.error(`Insufficient ${interval} klines: ${klines.length}${hint}`);
  process.exit(1);
};

const averageRange = (klines: Kline[]): number =>
  klines.reduce((sum, { high, low }) => sum + (parseFloat(high) - parseFloat(low)), 0) / ATR_PERIOD;

export const placeTradesAtFixedSteps = (
  klines: Kline[],
  { symbol, initialCapital, capitalPerTrade }: TrailingTrialConfig,
  { minKlines, barsBetweenTrades, barsLeftAtTheEnd, maxBarsInTrade }: TrialTradePlan,
): BacktestTradeSetup[] => {
  if (klines.length < minKlines) return [];

  return klines.flatMap((entry, index) => {
    const isEntryBar = index >= ATR_PERIOD && index < klines.length - barsLeftAtTheEnd && (index - ATR_PERIOD) % barsBetweenTrades === 0;
    if (!isEntryBar) return [];

    const entryPrice = parseFloat(entry.close);
    const atr = averageRange(klines.slice(index - ATR_PERIOD, index));
    const isLong = entryPrice > parseFloat(entry.open);
    const direction = isLong ? 1 : -1;
    const lastAllowedKline = klines[Math.min(index + maxBarsInTrade, klines.length - 1)] ?? entry;

    return [{
      id: `trade-${index}`,
      symbol,
      side: isLong ? 'LONG' : 'SHORT',
      entryPrice,
      entryTime: entry.closeTime,
      stopLoss: entryPrice - direction * (atr * STOP_LOSS_ATRS),
      takeProfit: entryPrice + direction * (atr * TAKE_PROFIT_ATRS),
      quantity: (initialCapital * capitalPerTrade) / entryPrice,
      atr,
      maxExitTime: lastAllowedKline.closeTime,
    }];
  });
};

export const runTrial = (
  trades: BacktestTradeSetup[],
  { long, short }: { long: DirectionalTrailingConfig; short: DirectionalTrailingConfig },
  { marketType }: TrailingTrialConfig,
  granularIndex: ReturnType<typeof createGranularPriceIndex>,
): TrialSummary => {
  const simulator = createTrailingStopSimulator(
    { trailingStopEnabled: true, long, short, useAdaptiveTrailing: false, marketType, useBnbDiscount: false, vipLevel: 0 },
    granularIndex,
  );
  const results = trades.map((trade) => simulator.simulateTrade(trade));
  const wins = results.filter(({ netPnl }) => netPnl > 0).length;
  const totalPnl = results.reduce((sum, { netPnl }) => sum + netPnl, 0);

  return {
    results,
    wins,
    losses: results.length - wins,
    winRate: (wins / trades.length) * 100,
    totalPnl,
    avgPnl: totalPnl / trades.length,
    trailingActivations: results.filter(({ trailingState }) => trailingState.isActivated).length,
  };
};
