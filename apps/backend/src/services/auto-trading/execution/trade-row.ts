import { calculateLiquidationPrice, type TradingSetup } from '@marketmind/types';
import type { NewTradeExecution } from '../../../db/schema';
import { toStoredAmount } from '../../../utils/stored-decimals';
import type { EffectiveAutoTradingConfig } from '../profile-applicator';
import type { ActiveWatcher } from '../types';

interface AutomaticTrade {
  watcher: ActiveWatcher;
  setup: TradingSetup;
  takeProfit: number | undefined;
  setupId: string;
  config: EffectiveAutoTradingConfig;
  entryPrice: number;
  quantity: number;
}

export const storedAsJson = (value: unknown): string | null => (value ? JSON.stringify(value) : null);

export const tradeRowOf = ({ watcher, setup, takeProfit, setupId, config, entryPrice, quantity }: AutomaticTrade): Omit<NewTradeExecution, 'id' | 'status'> => {
  const leverage = config.leverage ?? 1;
  const isLeveraged = watcher.marketType === 'FUTURES' && leverage > 1;

  return {
    userId: watcher.userId,
    walletId: watcher.walletId,
    setupId,
    setupType: setup.type,
    profileId: watcher.profileId,
    symbol: watcher.symbol,
    side: setup.direction,
    entryPrice: entryPrice.toString(),
    quantity: toStoredAmount(quantity),
    stopLoss: setup.stopLoss?.toString(),
    takeProfit: takeProfit?.toString(),
    openedAt: new Date(),
    entryOrderType: 'MARKET',
    marketType: watcher.marketType,
    leverage,
    entryInterval: watcher.interval,
    originalStopLoss: setup.stopLoss?.toString(),
    highestPriceSinceEntry: entryPrice.toString(),
    lowestPriceSinceEntry: entryPrice.toString(),
    triggerKlineIndex: setup.triggerKlineIndex,
    triggerKlineOpenTime: setup.triggerCandleData?.find(({ offset }) => offset === 0)?.openTime,
    triggerCandleData: storedAsJson(setup.triggerCandleData),
    triggerIndicatorValues: storedAsJson(setup.triggerIndicatorValues),
    fibonacciProjection: storedAsJson(setup.fibonacciProjection),
    liquidationPrice: isLeveraged ? calculateLiquidationPrice({ entryPrice, quantity, leverage, side: setup.direction }).toString() : undefined,
    entryCount: 1,
    firstEntryQuantity: toStoredAmount(quantity),
    lastEntryPrice: entryPrice.toString(),
  };
};
