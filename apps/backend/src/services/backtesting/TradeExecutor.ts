import type { Kline, MarketType, PositionSide, TradingSetup } from '@marketmind/types';
import { getDefaultFee } from '@marketmind/types';
import type { FibonacciTargetLevel } from '@marketmind/fibonacci';
import { checkEntryLevels } from '@marketmind/risk';
import { BACKTEST_DEFAULTS } from '../../constants';
import { generateShortId } from '../../utils/id';
import {
  calculateVolatilityAdjustment,
  resolveFibonacciTarget,
  validateMinNotional,
  validateMinProfit,
} from '../trade-validation';
import { calculatePositionSize } from './position-sizer';

const ROLLING_TRADES = 30;
const DETAILED_TRADES = 3;
const DEFAULT_KELLY_FRACTION = 0.25;
const DEFAULT_FIXED_SIZE_PERCENT = 10;

export interface TradeExecutorConfig {
  positionSizingMethod?: 'fixed-fractional' | 'risk-based' | 'kelly' | 'volatility';
  maxPositionSize?: number;
  riskPerTrade?: number;
  kellyFraction?: number;
  commission?: number;
  marketType?: MarketType;
  minProfitPercent?: number;
  minRiskRewardRatio?: number;
  minRiskRewardRatioLong?: number;
  minRiskRewardRatioShort?: number;
  stopLossPercent?: number;
  takeProfitPercent?: number;
  tpCalculationMode?: 'default' | 'fibonacci';
  fibonacciTargetLevel?: FibonacciTargetLevel;
  fibonacciTargetLevelLong?: FibonacciTargetLevel;
  fibonacciTargetLevelShort?: FibonacciTargetLevel;
}

export interface TradeStats {
  winRate: number;
  avgWinPercent: number;
  avgLossPercent: number;
}

export interface TradeResult {
  id: string;
  setupId: string;
  setupType: string;
  setupConfidence: number;
  entryTime: string;
  entryPrice: number;
  exitTime: string;
  exitPrice: number;
  side: PositionSide;
  quantity: number;
  stopLoss: number | undefined;
  takeProfit: number | undefined;
  pnl: number;
  pnlPercent: number;
  commission: number;
  netPnl: number;
  exitReason: 'STOP_LOSS' | 'TAKE_PROFIT' | 'EXIT_CONDITION' | 'MAX_BARS' | 'END_OF_PERIOD' | 'MANUAL' | 'LIQUIDATION';
  status: 'CLOSED';
  entryOrderType?: string;
}

interface Levels {
  stopLoss: number | undefined;
  takeProfit: number | undefined;
}

export interface PositionSizeResult {
  positionSize: number;
  positionValue: number;
  rationale?: string;
}

const averagePnlPercent = (trades: TradeResult[]): number =>
  trades.reduce((sum, { pnlPercent }) => sum + pnlPercent, 0) / trades.length;

const movedInFavor = (price: number, percent: number, direction: PositionSide): number =>
  price * (1 + (direction === 'LONG' ? percent : -percent) / 100);

const distancePercent = (price: number, level: number | undefined): string =>
  level ? (Math.abs((level - price) / price) * 100).toFixed(2) : 'N/A';

export class TradeExecutor {
  constructor(private readonly config: TradeExecutorConfig) {}

  calculateRollingStats(trades: TradeResult[], lookback = ROLLING_TRADES): TradeStats | null {
    const recentTrades = trades.slice(-lookback);
    const winners = recentTrades.filter(({ pnlPercent }) => pnlPercent > 0);
    const losers = recentTrades.filter(({ pnlPercent }) => pnlPercent < 0);
    if (winners.length === 0 || losers.length === 0) return null;

    return {
      winRate: winners.length / recentTrades.length,
      avgWinPercent: averagePnlPercent(winners),
      avgLossPercent: Math.abs(averagePnlPercent(losers)),
    };
  }

  resolveEntryPrice(signalKline: Kline): number {
    return parseFloat(signalKline.close);
  }

  resolveStopLossAndTakeProfit(setup: TradingSetup, entryPrice: number, tradesCount: number): Levels {
    const fibonacciTarget = this.config.tpCalculationMode === 'fibonacci' ? this.fibonacciTargetOf(setup, entryPrice) : null;
    const levels: Levels = {
      stopLoss: setup.stopLoss ?? this.fixedLevel(entryPrice, -(this.config.stopLossPercent ?? 0), setup.direction),
      takeProfit: fibonacciTarget ?? setup.takeProfit ?? this.fixedLevel(entryPrice, this.config.takeProfitPercent ?? 0, setup.direction),
    };
    if (tradesCount === 0) this.logFirstLevels(setup, entryPrice, levels, fibonacciTarget !== null);
    return levels;
  }

  private fixedLevel(entryPrice: number, percent: number, direction: PositionSide): number | undefined {
    return percent === 0 ? undefined : movedInFavor(entryPrice, percent, direction);
  }

  private logFirstLevels(setup: TradingSetup, entryPrice: number, { stopLoss, takeProfit }: Levels, isFibonacci: boolean): void {
    const sourceOf = (level: number | undefined): string => (level ? '✓ setup-ATR' : '! config-fixed');
    const takeProfitSource = isFibonacci ? '> fibonacci' : sourceOf(setup.takeProfit);
    console.log(
      `[TradeExecutor] First Trade SL/TP: ${sourceOf(setup.stopLoss)} ${distancePercent(entryPrice, stopLoss)}% | `
      + `${takeProfitSource} ${distancePercent(entryPrice, takeProfit)}%`,
    );
  }

  private fibonacciTargetOf({ fibonacciProjection, direction }: TradingSetup, entryPrice: number): number | null {
    return resolveFibonacciTarget({
      fibonacciProjection,
      entryPrice,
      direction,
      targetLevel: this.config.fibonacciTargetLevel,
      targetLevelLong: this.config.fibonacciTargetLevelLong,
      targetLevelShort: this.config.fibonacciTargetLevelShort,
    }).price;
  }

  calculatePositionSize(
    equity: number,
    entryPrice: number,
    stopLoss: number | undefined,
    trades: TradeResult[],
    tradesCount: number
  ): PositionSizeResult {
    const { positionSizingMethod: method = 'fixed-fractional', maxPositionSize, riskPerTrade = 2, kellyFraction = DEFAULT_KELLY_FRACTION } = this.config;

    if (method === 'fixed-fractional') {
      const positionSize = (equity * ((maxPositionSize ?? DEFAULT_FIXED_SIZE_PERCENT) / 100)) / entryPrice;
      return { positionSize, positionValue: positionSize * entryPrice };
    }

    const { positionSize, positionValue, rationale } = calculatePositionSize(equity, entryPrice, stopLoss, {
      method,
      riskPerTrade,
      kellyFraction,
      ...this.calculateRollingStats(trades),
      minPositionPercent: 1,
      maxPositionPercent: maxPositionSize ?? 100,
    });
    if (this.config.minProfitPercent !== undefined && tradesCount < DETAILED_TRADES) console.log(`[TradeExecutor] ${rationale}`);
    return { positionSize, positionValue, rationale };
  }

  async applyVolatilityAdjustment(
    positionSize: number,
    entryPrice: number,
    klines: Kline[],
    setupIndex: number,
    tradesCount: number
  ): Promise<{ positionSize: number; positionValue: number }> {
    const result = await calculateVolatilityAdjustment({
      klines,
      entryPrice,
      klineIndex: setupIndex,
    });

    if (result.isHighVolatility) {
      const adjustedSize = positionSize * result.factor;

      if (tradesCount < DETAILED_TRADES) {
        console.log(`[TradeExecutor] ${result.rationale}`);
      }

      return { positionSize: adjustedSize, positionValue: adjustedSize * entryPrice };
    }

    return { positionSize, positionValue: positionSize * entryPrice };
  }

  checkMinNotional(positionValue: number): boolean {
    const result = validateMinNotional({ positionValue });
    if (!result.isValid) {
      console.warn(`[TradeExecutor] ${result.reason}`);
      return false;
    }
    return true;
  }

  checkMinProfit(
    entryPrice: number,
    takeProfit: number | undefined,
    direction: PositionSide,
    minProfitPercent: number | undefined,
    commission: number
  ): boolean {
    const result = validateMinProfit({
      entryPrice,
      takeProfit,
      direction,
      minProfitPercent,
      commissionRate: commission,
    });

    if (!result.isValid) {
      console.warn(`[TradeExecutor] ${result.reason}`);
      return false;
    }

    return true;
  }

  checkRiskReward(
    entryPrice: number,
    stopLoss: number | undefined,
    takeProfit: number | undefined,
    direction: PositionSide,
    tradesCount: number
  ): boolean {
    const effectiveMinRR = direction === 'LONG'
      ? (this.config.minRiskRewardRatioLong ?? this.config.minRiskRewardRatio)
      : (this.config.minRiskRewardRatioShort ?? this.config.minRiskRewardRatio);

    const { rewardToRisk, refusal } = checkEntryLevels({
      side: direction,
      entryPrice,
      stopLoss: stopLoss === 0 ? null : stopLoss,
      takeProfit: takeProfit === 0 ? null : takeProfit,
      minRewardToRisk: effectiveMinRR ?? BACKTEST_DEFAULTS.MIN_RISK_REWARD_RATIO,
    });
    if (!refusal) return true;

    if (tradesCount < DETAILED_TRADES) console.warn(`[TradeExecutor] Entry refused: ${refusal}, R:R ${rewardToRisk?.toFixed(2) ?? '-'}`);
    return false;
  }

  createTrade(
    setup: TradingSetup,
    actualEntryTime: number,
    entryPrice: number,
    exitTime: string,
    exitPrice: number,
    positionSize: number,
    stopLoss: number | undefined,
    takeProfit: number | undefined,
    exitReason: TradeResult['exitReason']
  ): TradeResult {
    const priceDiff = setup.direction === 'LONG'
      ? exitPrice - entryPrice
      : entryPrice - exitPrice;

    const pnl = priceDiff * positionSize;
    const commissionRate = this.config.commission ?? getDefaultFee(this.config.marketType ?? 'FUTURES');
    const entryCommission = positionSize * entryPrice * commissionRate;
    const exitCommission = positionSize * exitPrice * commissionRate;
    const commission = entryCommission + exitCommission;
    const netPnl = pnl - commission;
    const positionValue = positionSize * entryPrice;
    const pnlPercent = (netPnl / positionValue) * 100;

    return {
      id: generateShortId(),
      setupId: setup.id,
      setupType: setup.type,
      setupConfidence: setup.confidence,
      entryTime: new Date(actualEntryTime).toISOString(),
      entryPrice,
      exitTime,
      exitPrice,
      side: setup.direction,
      quantity: positionSize,
      stopLoss,
      takeProfit,
      pnl,
      pnlPercent,
      commission,
      netPnl,
      exitReason,
      status: 'CLOSED',
      entryOrderType: setup.entryOrderType,
    };
  }
}
