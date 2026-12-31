import type { Kline, PositionSide, TradingSetup } from '@marketmind/types';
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

const DETAILED_TRADES = 3;

export interface TradeExecutorConfig {
  positionSizePercent: number;
  commission: number;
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
}

const movedInFavor = (price: number, percent: number, direction: PositionSide): number =>
  price * (1 + (direction === 'LONG' ? percent : -percent) / 100);

const distancePercent = (price: number, level: number | undefined): string =>
  level ? (Math.abs((level - price) / price) * 100).toFixed(2) : 'N/A';

export class TradeExecutor {
  constructor(private readonly config: TradeExecutorConfig) {}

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

  calculatePositionSize(equity: number, entryPrice: number): PositionSizeResult {
    const positionSize = (equity * (this.config.positionSizePercent / 100)) / entryPrice;
    return { positionSize, positionValue: positionSize * entryPrice };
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
    const { commission: commissionRate } = this.config;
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
