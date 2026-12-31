import { WhatToShow, BarSizeSetting } from '@stoqey/ib';
import type { Bar } from '@stoqey/ib';
import { INTERVAL_MS, TIME_MS, type Kline } from '@marketmind/types';
import type { Subscription } from 'rxjs';
import type { IExchangeKlineStream, KlineUpdate } from '../kline-stream';
import type { ExchangeId } from '../types';
import type { IBConnectionManager} from './connection-manager';
import { getDefaultConnectionManager } from './connection-manager';
import { createStockContract } from './stock-contract';
import { logger, serializeError } from '../../logging/logger';

type KlineUpdateHandler = (update: KlineUpdate) => void;

interface SubscriptionInfo {
  symbol: string;
  interval: string;
  subscription: Subscription;
  reqId: number;
}

const mapIntervalToBarSize = (interval: string): BarSizeSetting => {
  const mapping: Record<string, BarSizeSetting> = {
    '1m': BarSizeSetting.MINUTES_ONE,
    '5m': BarSizeSetting.MINUTES_FIVE,
    '15m': BarSizeSetting.MINUTES_FIFTEEN,
    '30m': BarSizeSetting.MINUTES_THIRTY,
    '1h': BarSizeSetting.HOURS_ONE,
    '2h': BarSizeSetting.HOURS_TWO,
    '4h': BarSizeSetting.HOURS_FOUR,
    '1d': BarSizeSetting.DAYS_ONE,
    '1w': BarSizeSetting.WEEKS_ONE,
    '1M': BarSizeSetting.MONTHS_ONE,
  };
  return mapping[interval] ?? BarSizeSetting.MINUTES_ONE;
};

const TIME_AT_THE_OPEN = '09:30:00';
const DAY_PATTERN = /^(\d{4})(\d{2})(\d{2})/;

const getNYTimezoneOffset = (date: Date): string => {
  const wallClockIn = (timeZone: string): number =>
    new Date(date.toLocaleString('en-US', { timeZone, hour12: false })).getTime();
  const diffHours = Math.round((wallClockIn('America/New_York') - wallClockIn('UTC')) / TIME_MS.HOUR);
  const sign = diffHours >= 0 ? '+' : '-';
  return `${sign}${String(Math.abs(diffHours)).padStart(2, '0')}:00`;
};

const parseIBDateTime = (ibTime: string): number => {
  const [datePart = '', timePart = TIME_AT_THE_OPEN] = ibTime.split(' ');
  if (ibTime.includes(' ') && !datePart) return Date.now();
  const isoDay = datePart.replace(DAY_PATTERN, '$1-$2-$3');
  return new Date(`${isoDay}T${timePart}${getNYTimezoneOffset(new Date())}`).getTime();
};

const getIntervalMs = (interval: string): number =>
  (INTERVAL_MS as Partial<Record<string, number>>)[interval] ?? TIME_MS.MINUTE;

const mapIBBarToKline = (bar: Bar, interval: string): Kline => {
  const openTime = parseIBDateTime(bar.time ?? '');
  const intervalMs = getIntervalMs(interval);

  return {
    openTime,
    closeTime: openTime + intervalMs - 1,
    open: String(bar.open ?? 0),
    high: String(bar.high ?? 0),
    low: String(bar.low ?? 0),
    close: String(bar.close ?? 0),
    volume: String(bar.volume ?? 0),
    quoteVolume: String((bar.volume ?? 0) * (bar.WAP ?? bar.close ?? 0)),
    trades: bar.count ?? 0,
    takerBuyBaseVolume: '0',
    takerBuyQuoteVolume: '0',
  };
};

export class IBKlineStream implements IExchangeKlineStream {
  readonly exchangeId: ExchangeId = 'INTERACTIVE_BROKERS';
  private connectionManager: IBConnectionManager;
  private subscriptions = new Map<string, SubscriptionInfo>();
  private handlers = new Set<KlineUpdateHandler>();
  private isRunning = false;

  constructor(connectionManager?: IBConnectionManager) {
    this.connectionManager = connectionManager ?? getDefaultConnectionManager();
  }

  private getSubscriptionKey(symbol: string, interval: string): string {
    return `${symbol}:${interval}`;
  }

  start(): void {
    if (this.isRunning) return;
    this.isRunning = true;
  }

  stop(): void {
    if (!this.isRunning) return;

    for (const [key, info] of this.subscriptions) {
      info.subscription.unsubscribe();
      this.subscriptions.delete(key);
    }

    this.isRunning = false;
  }

  async subscribe(symbol: string, interval: string): Promise<void> {
    const key = this.getSubscriptionKey(symbol, interval);

    if (this.subscriptions.has(key)) {
      return;
    }

    if (!this.connectionManager.isConnected) {
      await this.connectionManager.connect();
    }

    this.createSubscription(symbol, interval);
  }

  private createSubscription(symbol: string, interval: string): void {
    const key = this.getSubscriptionKey(symbol, interval);
    const contract = createStockContract(symbol);
    const barSize = mapIntervalToBarSize(interval);

    const observable = this.connectionManager.client.getHistoricalDataUpdates(
      contract,
      barSize,
      WhatToShow.TRADES,
      1
    );

    const subscription = observable.subscribe({
      next: (bar: Bar) => {
        const kline = mapIBBarToKline(bar, interval);
        const update: KlineUpdate = {
          symbol,
          interval,
          marketType: 'SPOT',
          kline,
          isClosed: true,
        };
        this.notifyHandlers(update);
      },
      error: (err) => {
        logger.error({ error: serializeError(err) }, `[IBKlineStream] Error for ${symbol}:${interval}`);
      },
    });

    this.subscriptions.set(key, {
      symbol,
      interval,
      subscription,
      reqId: 0,
    });
  }

  unsubscribe(symbol: string, interval: string): void {
    const key = this.getSubscriptionKey(symbol, interval);
    const info = this.subscriptions.get(key);

    if (info) {
      info.subscription.unsubscribe();
      this.subscriptions.delete(key);
    }
  }

  getSubscriptionCount(): number {
    return this.subscriptions.size;
  }

  onKlineUpdate(handler: KlineUpdateHandler): void {
    this.handlers.add(handler);
  }

  private notifyHandlers(update: KlineUpdate): void {
    for (const handler of this.handlers) {
      try {
        handler(update);
      } catch (error) {
        logger.error({ error: serializeError(error) }, '[IBKlineStream] Handler error');
      }
    }
  }

  async getHistoricalData(
    symbol: string,
    interval: string,
    durationStr: string,
    endDateTime?: string,
    useRTH = false
  ): Promise<Kline[]> {
    if (!this.connectionManager.isConnected) {
      await this.connectionManager.connect();
    }

    const contract = createStockContract(symbol);
    const barSize = mapIntervalToBarSize(interval);

    const bars = await this.connectionManager.client.getHistoricalData(
      contract,
      endDateTime,
      durationStr,
      barSize,
      WhatToShow.TRADES,
      useRTH ? 1 : 0,
      1
    );

    return bars.map((bar) => mapIBBarToKline(bar, interval));
  }
}
