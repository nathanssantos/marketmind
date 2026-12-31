import { TRAILING_STOP_CONFIG, TRAILING_STOP_USER_DEFAULTS } from '@marketmind/types';
import type { GranularPriceIndex } from '../../../src/services/backtesting/trailing-stop-backtest/GranularPriceIndex.js';
import { TrailingStopSimulator } from '../../../src/services/backtesting/trailing-stop-backtest/TrailingStopSimulator.js';
import type { BacktestTradeSetup, TrailingExitReason } from '../../../src/services/backtesting/trailing-stop-backtest/types.js';
import { splitByDirection, summarizeTrades } from '../shared/performance.js';
import type { Series } from './backtest-runs.js';
import { TRAILING_STOP_GRID } from './plan.js';
import type { RunOutcome, TrailingStopCombo, TrailingStopResultRow } from './types.js';

const FALLBACK_STOP_LOSS_FACTOR = { LONG: 0.98, SHORT: 1.02 };
const FALLBACK_TAKE_PROFIT_FACTOR = { LONG: 1.04, SHORT: 0.96 };

export const trailingStopCombos = (): TrailingStopCombo[] => {
  const grid = TRAILING_STOP_GRID;
  const activations = grid.activationPercentLong.flatMap((long) => grid.activationPercentShort.map((short) => ({ long, short })));
  const distances = grid.distancePercentLong.flatMap((long) => grid.distancePercentShort.map((short) => ({ long, short })));

  return activations.flatMap((activation) =>
    distances.flatMap((distance) =>
      grid.stopOffsetPercent.map((stopOffset) => ({
        name: `aL${activation.long}-aS${activation.short}-dL${distance.long}-dS${distance.short}-off${stopOffset}`,
        activationLong: activation.long,
        activationShort: activation.short,
        distanceLong: distance.long,
        distanceShort: distance.short,
        stopOffset,
      }))));
};

const timeOf = (time: string | number): number => (typeof time === 'string' ? new Date(time).getTime() : time);

export const tradesToSimulate = ({ trades, setupDetections }: RunOutcome, symbol: string): BacktestTradeSetup[] => {
  const setupsById = new Map(setupDetections.map((setup) => [setup.id, setup]));

  return trades.map((trade) => {
    const setup = trade.setupId ? setupsById.get(trade.setupId) : undefined;
    return {
      id: trade.id,
      symbol,
      side: trade.side,
      entryPrice: trade.entryPrice,
      entryTime: timeOf(trade.entryTime),
      stopLoss: trade.stopLoss ?? trade.entryPrice * FALLBACK_STOP_LOSS_FACTOR[trade.side],
      takeProfit: trade.takeProfit ?? trade.entryPrice * FALLBACK_TAKE_PROFIT_FACTOR[trade.side],
      quantity: trade.quantity,
      atr: setup?.atr,
      fibonacciProjection: setup?.fibonacciProjection ?? null,
      maxExitTime: trade.exitTime === undefined ? undefined : timeOf(trade.exitTime),
    };
  });
};

export interface TrailingStopTrial extends Series {
  baseConfigId: string;
  combo: TrailingStopCombo;
  tradeSetups: BacktestTradeSetup[];
  granularIndex: GranularPriceIndex;
}

const simulatorOf = ({ activationLong, activationShort, distanceLong, distanceShort, stopOffset }: TrailingStopCombo, granularIndex: GranularPriceIndex): TrailingStopSimulator => {
  const sharedSettings = { atrMultiplier: TRAILING_STOP_CONFIG.ATR_MULTIPLIER, stopOffsetPercent: stopOffset };
  return new TrailingStopSimulator({
    trailingStopEnabled: true,
    long: { activationPercent: activationLong, distancePercent: distanceLong, ...sharedSettings },
    short: { activationPercent: activationShort, distancePercent: distanceShort, ...sharedSettings },
    useAdaptiveTrailing: TRAILING_STOP_USER_DEFAULTS.useAdaptiveTrailing,
    marketType: 'FUTURES',
    useBnbDiscount: false,
    vipLevel: 0,
  }, granularIndex);
};

export const simulateTrailingStop = ({ baseConfigId, combo, tradeSetups, granularIndex, symbol, timeframe }: TrailingStopTrial): TrailingStopResultRow => {
  const simulator = simulatorOf(combo, granularIndex);
  const simulated = tradeSetups.map((setup) => {
    const { exitReason, pnlPercent } = simulator.simulateTrade(setup);
    return { side: setup.side, exitReason, pnlPercent };
  });
  const exitsBy = (reason: TrailingExitReason): number => simulated.filter(({ exitReason }) => exitReason === reason).length;
  const { trades, winRate, pnlPercent } = summarizeTrades(simulated);
  const { name, ...distances } = combo;

  return {
    configId: `${baseConfigId}|${name}`,
    baseConfigId,
    ...distances,
    symbol,
    timeframe,
    totalTrades: trades,
    winRate,
    totalPnlPercent: pnlPercent,
    maxDrawdownPercent: 0,
    sharpeRatio: 0,
    trailingStopExits: exitsBy('TRAILING_STOP'),
    takeProfitExits: exitsBy('TAKE_PROFIT'),
    stopLossExits: exitsBy('STOP_LOSS'),
    ...splitByDirection(simulated),
  };
};
