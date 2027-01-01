import type { Kline, PositionSide } from '@marketmind/types';

const DEFAULT_SLIPPAGE_PERCENT = 0.1;
const EXIT_SIGNAL: Record<PositionSide, number> = { LONG: 1, SHORT: -1 };

export interface ExitConfig {
  slippagePercent?: number;
}

export interface ExitResult {
  exitPrice: number;
  exitTime: string;
  exitReason: 'STOP_LOSS' | 'TAKE_PROFIT' | 'EXIT_CONDITION' | 'END_OF_PERIOD';
}

interface LevelHit {
  hit: 'SL' | 'TP' | null;
  price: number | undefined;
}

const isAtOrBelow = (price: number, level = 0): boolean => level !== 0 && price <= level;
const isAtOrAbove = (price: number, level = 0): boolean => level !== 0 && price >= level;

const exitAt = (kline: Kline, exitPrice: number, exitReason: ExitResult['exitReason']): ExitResult => ({
  exitPrice,
  exitTime: new Date(kline.openTime).toISOString(),
  exitReason,
});

interface CandleAndLevels {
  direction: PositionSide;
  high: number;
  low: number;
  open: number;
  close: number;
  stopLoss: number | undefined;
  takeProfit: number | undefined;
}

interface TradeToFollow {
  direction: PositionSide;
  klines: Kline[];
  entryIndex: number;
  stopLoss: number | undefined;
  takeProfit: number | undefined;
  exitSignals?: (number | null)[];
}

export class ExitManager {
  constructor(private readonly config: ExitConfig) {}

  checkStopLossAndTakeProfit({ direction, high, low, open, close, stopLoss, takeProfit }: CandleAndLevels): LevelHit {
    const isLong = direction === 'LONG';
    const isStopHit = isLong ? isAtOrBelow(low, stopLoss) : isAtOrAbove(high, stopLoss);
    const isTargetHit = isLong ? isAtOrAbove(high, takeProfit) : isAtOrBelow(low, takeProfit);
    if (!isStopHit && !isTargetHit) return { hit: null, price: undefined };

    const closedInFavor = isLong === (close > open);
    const isTargetFirst = isTargetHit && (!isStopHit || closedInFavor);
    return isTargetFirst ? { hit: 'TP', price: takeProfit } : { hit: 'SL', price: stopLoss };
  }

  applySlippage(exitPrice: number, exitReason: string, direction: PositionSide): number {
    if (exitReason !== 'STOP_LOSS' && exitReason !== 'TAKE_PROFIT') return exitPrice;
    const slippage = exitPrice * ((this.config.slippagePercent ?? DEFAULT_SLIPPAGE_PERCENT) / 100);
    return direction === 'LONG' ? exitPrice - slippage : exitPrice + slippage;
  }

  findExit({ direction, klines, entryIndex, stopLoss, takeProfit, exitSignals = [] }: TradeToFollow): ExitResult | null {
    for (let index = entryIndex + 1; index < klines.length; index++) {
      const kline = klines[index];
      if (!kline) continue;
      const close = parseFloat(kline.close);
      if (exitSignals[index] === EXIT_SIGNAL[direction]) return exitAt(kline, close, 'EXIT_CONDITION');

      const exit = this.exitAtLevel(direction, kline, stopLoss, takeProfit);
      if (exit) return exit;
    }

    const lastKline = klines.at(-1);
    return lastKline ? exitAt(lastKline, parseFloat(lastKline.close), 'END_OF_PERIOD') : null;
  }

  private exitAtLevel(direction: PositionSide, kline: Kline, stopLoss?: number, takeProfit?: number): ExitResult | null {
    const { hit, price } = this.checkStopLossAndTakeProfit({
      direction,
      high: parseFloat(kline.high),
      low: parseFloat(kline.low),
      open: parseFloat(kline.open),
      close: parseFloat(kline.close),
      stopLoss,
      takeProfit,
    });
    if (hit === null || price === undefined) return null;
    const exitReason = hit === 'TP' ? 'TAKE_PROFIT' : 'STOP_LOSS';
    return exitAt(kline, this.applySlippage(price, exitReason, direction), exitReason);
  }
}
