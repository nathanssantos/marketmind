import { resolveManualTrailingActivation, resolveTrailingActivationMode } from '@marketmind/utils';
import { eq } from 'drizzle-orm';
import { db } from '../../db';
import { symbolTrailingStopOverrides, type AutoTradingConfig, type SymbolTrailingStopOverride, type TradeExecution } from '../../db/schema';
import { logger } from '../../logging/logger';
import { formatPrice } from '../../utils/formatters';
import { getWebSocketService } from '../websocket';

interface ActivationReading {
  execution: TradeExecution;
  symbolOverride: SymbolTrailingStopOverride | undefined;
  walletConfig: AutoTradingConfig | undefined;
  currentPrice: number;
}

const columnsOfAnActivation = ({ side }: TradeExecution, override: SymbolTrailingStopOverride): Partial<SymbolTrailingStopOverride> =>
  side === 'LONG'
    ? { manualTrailingActivatedLong: true, trailingActivationSetAtLong: override.trailingActivationSetAtLong ?? new Date() }
    : { manualTrailingActivatedShort: true, trailingActivationSetAtShort: override.trailingActivationSetAtShort ?? new Date() };

const announceActivation = ({ walletId, symbol, side, entryPrice }: TradeExecution, activationPrice: number, currentPrice: number): void => {
  logger.info({
    symbol,
    side,
    activationPrice,
    currentPrice,
    activationPercent: activationPrice / parseFloat(entryPrice),
  }, 'Trailing stop auto-activated: price crossed activation line');

  getWebSocketService()?.emitRiskAlert(walletId, {
    type: 'TRAILING_ACTIVATED',
    level: 'info',
    symbol,
    message: `Trailing stop ${side} activated for ${symbol} — price crossed ${formatPrice(activationPrice)}`,
    data: { side, activationPrice, currentPrice },
    timestamp: Date.now(),
  });
};

export const isHeldByManualActivation = async ({ execution, symbolOverride, walletConfig, currentPrice }: ActivationReading): Promise<boolean> => {
  const { side } = execution;
  if (resolveTrailingActivationMode({ side, symbolConfig: symbolOverride, walletConfig }) !== 'manual') return false;

  const activation = resolveManualTrailingActivation({ side, entryPrice: parseFloat(execution.entryPrice), symbolConfig: symbolOverride });
  if (activation.kind === 'never' || !symbolOverride) return true;
  if (activation.kind !== 'atPrice') return false;

  const hasCrossed = side === 'LONG' ? currentPrice >= activation.price : currentPrice <= activation.price;
  if (!hasCrossed) return true;

  await db.update(symbolTrailingStopOverrides)
    .set({ ...columnsOfAnActivation(execution, symbolOverride), updatedAt: new Date() })
    .where(eq(symbolTrailingStopOverrides.id, symbolOverride.id));
  announceActivation(execution, activation.price, currentPrice);
  return false;
};
