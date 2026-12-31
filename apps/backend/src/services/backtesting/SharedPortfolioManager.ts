import {
  calculateDrawdownPercent,
  calculateDynamicExposure,
  calculateMaxDailyLoss,
  calculatePositionExposure,
  calculateRiskToStop,
  canOpenNewPosition,
  checkEntryLevels,
  hasReachedDailyLoss,
  hasReachedMaxPositions,
  isCoolingDown,
  type ExposureConfig,
} from '@marketmind/risk';
import { getNextOpenTime, type BacktestTrade, type PositionSide, type TimeInterval, type TradingSetup } from '@marketmind/types';
import { generateEntityId } from '../../utils/id';

type ExitReason = BacktestTrade['exitReason'];

export interface PortfolioConfig {
  initialCapital: number;
  positionSizePercent: number;
  maxPositionSizePercent: number;
  maxConcurrentPositions: number;
  dailyLossLimitPercent: number;
  cooldownMinutes?: number;
  minRiskRewardRatio: number;
}

export interface SharedPosition {
  id: string;
  watcherSymbol: string;
  watcherInterval: string;
  setupType: string;
  side: PositionSide;
  entryPrice: number;
  quantity: number;
  entryTime: number;
  stopLoss?: number;
  takeProfit?: number;
  positionValue: number;
}

export interface TradeResult {
  position: SharedPosition;
  exitPrice: number;
  exitTime: number;
  pnl: number;
  pnlPercent: number;
  exitReason: ExitReason;
  commission: number;
  netPnl: number;
}

export interface FilterCheckResult {
  passed: boolean;
  reason?: string;
  failedCheck?: string;
}

const PASSED: FilterCheckResult = { passed: true };

const refused = (reason: string): FilterCheckResult => ({ passed: false, reason });

const formatDate = (timestamp: number): string => new Date(timestamp).toISOString().slice(0, 10);

const cooldownKeyOf = (setupType: string, symbol: string, interval: string): string => `${setupType}-${symbol}-${interval}`;

export class SharedPortfolioManager {
  private equity: number;
  private peakEquity: number;
  private openPositions: SharedPosition[] = [];
  private closedTrades: TradeResult[] = [];
  private dailyPnl = new Map<string, number>();
  private lastCloseTimes = new Map<string, number>();

  constructor(private readonly config: PortfolioConfig) {
    this.equity = config.initialCapital;
    this.peakEquity = config.initialCapital;
  }

  getExposureConfig(): ExposureConfig {
    return {
      positionSizePercent: this.config.positionSizePercent,
      maxPositionSizePercent: this.config.maxPositionSizePercent,
      maxConcurrentPositions: this.config.maxConcurrentPositions,
    };
  }

  calculateExposureForNewPosition(): {
    exposurePerWatcher: number;
    maxPositionValue: number;
    maxTotalExposure: number;
  } {
    return calculateDynamicExposure(this.equity, this.getExposureConfig());
  }

  getCurrentExposure(): number {
    return calculatePositionExposure(
      this.openPositions.map((p) => ({
        entryPrice: p.entryPrice,
        quantity: p.quantity,
      }))
    );
  }

  canOpenPosition(positionValue: number): FilterCheckResult {
    const { maxTotalExposure } = this.calculateExposureForNewPosition();
    const currentExposure = this.getCurrentExposure();

    const result = canOpenNewPosition(currentExposure, positionValue, maxTotalExposure);

    return {
      passed: result.allowed,
      reason: result.reason,
    };
  }

  checkMaxPositions(): FilterCheckResult {
    const { maxConcurrentPositions } = this.config;
    const isFull = hasReachedMaxPositions({ openPositions: this.openPositions.length, maxConcurrentPositions });
    return isFull ? refused(`Max concurrent positions reached (${maxConcurrentPositions})`) : PASSED;
  }

  checkCooldown(setupType: string, symbol: string, interval: string, setupTime: number): FilterCheckResult {
    const startedAt = this.lastCloseTimes.get(cooldownKeyOf(setupType, symbol, interval));
    if (startedAt === undefined) return PASSED;

    const candle = interval as TimeInterval;
    const { cooldownMinutes } = this.config;
    const isActive = isCoolingDown({ startedAt, now: getNextOpenTime(setupTime, candle), interval: candle, cooldownMinutes });
    return isActive ? refused('Cooldown active') : PASSED;
  }

  checkDailyLossLimit(currentDate: string, newTradeRisk = 0): FilterCheckResult {
    const dailyPnl = this.dailyPnl.get(currentDate) ?? 0;
    const maxDailyLoss = calculateMaxDailyLoss(this.config.initialCapital, this.config.dailyLossLimitPercent);
    if (!hasReachedDailyLoss({ dailyPnl, maxDailyLoss, newTradeRisk })) return PASSED;
    return refused(`Daily loss limit reached (${dailyPnl.toFixed(2)} with ${newTradeRisk.toFixed(2)} at risk, limit -${maxDailyLoss.toFixed(2)})`);
  }

  checkOppositeDirection(symbol: string, direction: PositionSide): FilterCheckResult {
    const hasOpposite = this.openPositions.some(({ watcherSymbol, side }) => watcherSymbol === symbol && side !== direction);
    return hasOpposite ? refused('Opposite direction position exists (One-Way Mode)') : PASSED;
  }

  checkRiskReward({ stopLoss, takeProfit, entryPrice, direction }: TradingSetup): FilterCheckResult {
    if (!stopLoss) return refused('Missing stop loss');

    const { minRiskRewardRatio: minRewardToRisk } = this.config;
    const { rewardToRisk, refusal } = checkEntryLevels({ side: direction, entryPrice, stopLoss, takeProfit: takeProfit === 0 ? null : takeProfit, minRewardToRisk });
    if (!refusal) return PASSED;
    if (refusal === 'STOP_ALREADY_PASSED') return refused('Invalid stop loss - no risk');
    return refused(`Insufficient R:R (${rewardToRisk?.toFixed(2)} < ${minRewardToRisk})`);
  }

  checkWatcherPositionLimit(symbol: string, interval: string): FilterCheckResult {
    const hasPosition = this.openPositions.some(({ watcherSymbol, watcherInterval }) => watcherSymbol === symbol && watcherInterval === interval);
    return hasPosition ? refused('Watcher already has an open position') : PASSED;
  }

  runAllFilters(setup: TradingSetup, symbol: string, interval: string, currentTime: number, positionValue: number): FilterCheckResult {
    const { type, direction, entryPrice, stopLoss } = setup;
    const newTradeRisk = stopLoss
      ? calculateRiskToStop({ side: direction, positions: [{ entryPrice, quantity: positionValue / entryPrice, stopLoss }] })
      : 0;

    const checks: Record<string, () => FilterCheckResult> = {
      riskReward: () => this.checkRiskReward(setup),
      maxPositions: () => this.checkMaxPositions(),
      cooldown: () => this.checkCooldown(type, symbol, interval, currentTime),
      dailyLoss: () => this.checkDailyLossLimit(formatDate(currentTime), newTradeRisk),
      oppositeDirection: () => this.checkOppositeDirection(symbol, direction),
      watcherLimit: () => this.checkWatcherPositionLimit(symbol, interval),
      exposure: () => this.canOpenPosition(positionValue),
    };

    for (const [failedCheck, check] of Object.entries(checks)) {
      const { passed, reason } = check();
      if (!passed) return { passed, reason: `[${failedCheck}] ${reason}`, failedCheck };
    }
    return PASSED;
  }

  openPosition(
    setup: TradingSetup,
    symbol: string,
    interval: string,
    quantity: number,
    entryTime: number
  ): SharedPosition {
    const positionValue = setup.entryPrice * quantity;

    const position: SharedPosition = {
      id: generateEntityId(),
      watcherSymbol: symbol,
      watcherInterval: interval,
      setupType: setup.type,
      side: setup.direction,
      entryPrice: setup.entryPrice,
      quantity,
      entryTime,
      stopLoss: setup.stopLoss,
      takeProfit: setup.takeProfit,
      positionValue,
    };

    this.openPositions.push(position);

    return position;
  }

  closePosition(
    positionId: string,
    exitPrice: number,
    exitTime: number,
    exitReason: ExitReason,
    commission: number
  ): TradeResult | undefined {
    const position = this.openPositions.find(({ id }) => id === positionId);
    if (!position) return undefined;
    this.openPositions = this.openPositions.filter(({ id }) => id !== positionId);

    const priceMove = position.side === 'LONG' ? exitPrice - position.entryPrice : position.entryPrice - exitPrice;
    const pnl = priceMove * position.quantity;
    const netPnl = pnl - commission;
    const pnlPercent = (pnl / position.positionValue) * 100;

    const tradeResult: TradeResult = {
      position,
      exitPrice,
      exitTime,
      pnl,
      pnlPercent,
      exitReason,
      commission,
      netPnl,
    };

    this.closedTrades.push(tradeResult);
    this.updateEquity(netPnl, formatDate(exitTime));
    this.lastCloseTimes.set(cooldownKeyOf(position.setupType, position.watcherSymbol, position.watcherInterval), exitTime);

    return tradeResult;
  }

  updateEquity(pnl: number, date: string): void {
    this.equity += pnl;

    if (this.equity > this.peakEquity) {
      this.peakEquity = this.equity;
    }

    const currentDaily = this.dailyPnl.get(date) ?? 0;
    this.dailyPnl.set(date, currentDaily + pnl);
  }

  getEquity(): number {
    return this.equity;
  }

  getMaxDrawdown(): number {
    return this.peakEquity - this.equity;
  }

  getMaxDrawdownPercent(): number {
    return calculateDrawdownPercent(this.peakEquity, this.equity);
  }

  getOpenPositions(): SharedPosition[] {
    return [...this.openPositions];
  }

  getClosedTrades(): TradeResult[] {
    return [...this.closedTrades];
  }
}
