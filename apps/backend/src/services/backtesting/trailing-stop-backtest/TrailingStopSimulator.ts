import { getRoundTripFee, type Kline, type MarketType } from '@marketmind/types';
import { resolveTrailingDistances } from '@marketmind/trading-core';
import { placeTrailingStop, resolveTrailingOffset } from '@marketmind/utils';
import { DEFAULT_TRAILING_STOP_CONFIG } from '../../trailing-stop/trailing-stop';
import {
  computeTrailingStopCore,
  hasReachedTPProgressThreshold,
  type TrailingStopCoreInput,
  type TrailingStopCoreConfig,
} from '../../trailing-stop/trailing-stop-core';
import type { GranularPriceIndex } from './GranularPriceIndex';
import type {
  BacktestTradeSetup,
  DirectionalTrailingConfig,
  TrailingSimulationState,
  TrailingSimulationResult,
  TrailingExitReason,
} from './types';

export interface TrailingStopSimulatorConfig {
  trailingStopEnabled: boolean;
  long: DirectionalTrailingConfig;
  short: DirectionalTrailingConfig;
  useAdaptiveTrailing: boolean;
  marketType: MarketType;
  useBnbDiscount: boolean;
  vipLevel: number;
}

type PathSummary = Omit<TrailingSimulationResult['pricePathSummary'], 'timeToActivation'>;

interface Exit {
  price: number;
  time: number;
  reason: TrailingExitReason;
}

const candlePricesOf = ({ high, low, close }: Kline): Record<'high' | 'low' | 'close', number> => ({
  high: Number.parseFloat(high),
  low: Number.parseFloat(low),
  close: Number.parseFloat(close),
});

const initialStateOf = ({ entryPrice, stopLoss }: BacktestTradeSetup): TrailingSimulationState => ({
  isActivated: false,
  activatedAt: null,
  highestPrice: entryPrice,
  lowestPrice: entryPrice,
  currentStopLoss: stopLoss,
  stopLossHistory: [],
});

const extendPath = (path: PathSummary, { side, entryPrice }: BacktestTradeSetup, high: number, low: number): void => {
  const above = (high - entryPrice) / entryPrice;
  const below = (entryPrice - low) / entryPrice;
  path.totalBarsInTrade++;
  path.maxFavorableExcursion = Math.max(path.maxFavorableExcursion, side === 'LONG' ? above : below);
  path.maxAdverseExcursion = Math.max(path.maxAdverseExcursion, side === 'LONG' ? below : above);
};

const exitOf = (
  { side, takeProfit }: BacktestTradeSetup,
  { currentStopLoss, isActivated }: TrailingSimulationState,
  { high, low, time }: { high: number; low: number; time: number },
): Exit | null => {
  const isLong = side === 'LONG';
  const hasHitStop = isLong ? low <= currentStopLoss : high >= currentStopLoss;
  const hasHitTarget = isLong ? high >= takeProfit : low <= takeProfit;
  if (hasHitStop) {
    return { price: currentStopLoss, time, reason: isActivated ? 'TRAILING_STOP' : 'STOP_LOSS' };
  }
  return hasHitTarget ? { price: takeProfit, time, reason: 'TAKE_PROFIT' } : null;
};

export class TrailingStopSimulator {
  private readonly feePercent: number;

  constructor(
    private readonly config: TrailingStopSimulatorConfig,
    private readonly granularIndex: GranularPriceIndex,
  ) {
    const { marketType, useBnbDiscount, vipLevel } = config;
    this.feePercent = getRoundTripFee({ marketType, useBnbDiscount, vipLevel });
  }

  simulateTrade(trade: BacktestTradeSetup): TrailingSimulationResult {
    const state = initialStateOf(trade);
    const path: PathSummary = { maxFavorableExcursion: 0, maxAdverseExcursion: 0, totalBarsInTrade: 0 };
    const maxExitTime = trade.maxExitTime ?? this.granularIndex.lastTimestamp;

    for (const kline of this.granularIndex.iterate(trade.entryTime, maxExitTime)) {
      const { high, low, close } = candlePricesOf(kline);
      extendPath(path, trade, high, low);

      const exit = exitOf(trade, state, { high, low, time: kline.closeTime });
      if (exit) return this.createResult(trade, state, exit, path);

      if (trade.side === 'LONG') state.highestPrice = Math.max(state.highestPrice, high);
      else state.lowestPrice = Math.min(state.lowestPrice, low);
      if (this.config.trailingStopEnabled) this.processTrailingStop(kline, close, trade, state);
    }

    const lastKline = this.granularIndex.getKlineBefore(maxExitTime + 1);
    return this.createResult(trade, state, {
      price: lastKline ? candlePricesOf(lastKline).close : trade.entryPrice,
      time: lastKline?.closeTime ?? maxExitTime,
      reason: 'END_OF_PERIOD',
    }, path);
  }

  private processTrailingStop(
    kline: Kline,
    currentPrice: number,
    trade: BacktestTradeSetup,
    state: TrailingSimulationState
  ): void {
    const dirConfig = trade.side === 'LONG' ? this.config.long : this.config.short;

    if (!state.isActivated) {
      if (!this.reachesActivation(currentPrice, trade, dirConfig)) return;
      state.isActivated = true;
      state.activatedAt = kline.closeTime;
    }

    const coreConfig: TrailingStopCoreConfig = {
      ...resolveTrailingDistances({
        isAdaptive: this.config.useAdaptiveTrailing,
        atr: trade.atr,
        price: currentPrice,
        fixed: {
          atrMultiplier: dirConfig.atrMultiplier,
          minTrailingDistancePercent: DEFAULT_TRAILING_STOP_CONFIG.minTrailingDistancePercent,
        },
      }),
      trailingDistancePercent: dirConfig.distancePercent / 100,
      useFibonacciThresholds: !!trade.fibonacciProjection,
      activationPercentLong: this.config.long.activationPercent / 100,
      activationPercentShort: this.config.short.activationPercent / 100,
    };

    const coreInput: TrailingStopCoreInput = {
      entryPrice: trade.entryPrice,
      currentPrice,
      currentStopLoss: state.currentStopLoss,
      side: trade.side,
      takeProfit: trade.takeProfit,
      atr: trade.atr,
      highestPrice: state.highestPrice,
      lowestPrice: state.lowestPrice,
      fibonacciProjection: trade.fibonacciProjection,
    };

    const result = computeTrailingStopCore(coreInput, coreConfig);

    if (!result) return;

    const newStopLoss = placeTrailingStop({
      side: trade.side,
      entryPrice: trade.entryPrice,
      candidateStop: result.newStopLoss,
      currentStop: state.currentStopLoss,
      currentPrice,
      offset: resolveTrailingOffset({
        configuredOffset: dirConfig.stopOffsetPercent ?? 0,
        distanceMode: dirConfig.trailingDistanceMode,
        atr: trade.atr,
        price: currentPrice,
      }),
      fees: { marketType: this.config.marketType, useBnbDiscount: this.config.useBnbDiscount, vipLevel: this.config.vipLevel },
    });
    if (newStopLoss === null) return;

    state.currentStopLoss = newStopLoss;
    state.stopLossHistory.push({ timestamp: kline.closeTime, price: newStopLoss, reason: result.reason });
  }

  private reachesActivation(
    currentPrice: number,
    { side, entryPrice, takeProfit, fibonacciProjection }: BacktestTradeSetup,
    { activationPercent }: DirectionalTrailingConfig,
  ): boolean {
    const isLong = side === 'LONG';
    const activationLevel = activationPercent / 100;
    return hasReachedTPProgressThreshold(
      entryPrice,
      currentPrice,
      takeProfit,
      fibonacciProjection,
      isLong,
      isLong ? activationLevel : undefined,
      isLong ? undefined : activationLevel,
    );
  }

  private createResult(trade: BacktestTradeSetup, state: TrailingSimulationState, exit: Exit, path: PathSummary): TrailingSimulationResult {
    const { id, side, entryPrice, entryTime, quantity } = trade;
    const priceMove = side === 'LONG' ? exit.price - entryPrice : entryPrice - exit.price;
    const pnl = priceMove * quantity;
    const commission = entryPrice * quantity * this.feePercent;

    return {
      tradeId: id,
      exitPrice: exit.price,
      exitTime: exit.time,
      exitReason: exit.reason,
      trailingState: { ...state },
      pnl,
      pnlPercent: (priceMove / entryPrice) * 100,
      commission,
      netPnl: pnl - commission,
      pricePathSummary: { ...path, timeToActivation: state.activatedAt ? state.activatedAt - entryTime : null },
    };
  }
}

export const createTrailingStopSimulator = (
  config: TrailingStopSimulatorConfig,
  granularIndex: GranularPriceIndex,
): TrailingStopSimulator => new TrailingStopSimulator(config, granularIndex);
