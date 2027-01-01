import type { TimeInterval, MarketType } from '@marketmind/types';
import { serializeError } from '../../utils/errors';
import { logger } from '../../logging/logger';

export interface StoredSeries {
  symbol: string;
  interval: string;
  marketType: MarketType;
}

export class StoredCandleRepair {
  private lastStartedAt = new Map<string, number>();

  constructor(private readonly minIntervalMs: number) {}

  startInBackground({ symbol, interval, marketType }: StoredSeries): void {
    const key = `${symbol}:${interval}:${marketType}`;
    const lastStartedAt = this.lastStartedAt.get(key);
    if (lastStartedAt !== undefined && Date.now() - lastStartedAt < this.minIntervalMs) return;
    this.lastStartedAt.set(key, Date.now());
    void this.repair({ symbol, interval, marketType });
  }

  private async repair({ symbol, interval, marketType }: StoredSeries): Promise<void> {
    try {
      const { getKlineMaintenance } = await import('../kline-maintenance');
      await getKlineMaintenance().forceCheckSymbol(symbol, interval as TimeInterval, marketType);
    } catch (error) {
      logger.warn({ symbol, interval, marketType, error: serializeError(error) }, 'Could not check the stored candles against the exchange');
    }
  }
}
