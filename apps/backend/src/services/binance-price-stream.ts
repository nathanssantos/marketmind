import type { MarketType } from '@marketmind/types';
import { serializeError } from '../utils/errors';
import { WebsocketClient, getWsKeyForProductGroup, type WsKey } from 'binance';
import { and, eq, inArray } from 'drizzle-orm';
import { ROOM_PREFIXES } from '@marketmind/types';
import { AUTO_TRADING_TIMING, TIME_MS, WEBSOCKET_CONFIG } from '../constants';
import { db } from '../db';
import type { TradeExecution } from '../db/schema';
import { tradeExecutions } from '../db/schema';
import { silentWsLogger } from './binance-client';
import { logger } from './logger';
import { positionMonitorService } from './position-monitor';
import { getWebSocketService } from './websocket';

/**
 * Custom symbols (basket/synthetic — POLITIFI, MAGNIFICENT7, etc.) are NOT
 * listed on Binance, so subscribing to them on the public aggTrade stream
 * causes the connection to be closed by the exchange. The custom-symbol
 * service emits its own synthesized aggTrades, so the price-stream layer
 * must filter them out of every subscription path. Imported lazily — same
 * pattern as `websocket.ts:35` — because custom-symbol-service imports
 * back into the websocket layer and we'd otherwise hit a circular dep at
 * module-eval time.
 */
interface CustomSymbolBridge {
  isCustomSymbolSync: (s: string) => boolean;
  getComponentSymbols: () => Array<{ symbol: string; marketType: 'SPOT' | 'FUTURES' }>;
}
let _getCustomSymbolService: (() => CustomSymbolBridge | null) | null = null;
let _customSymbolImportPromise: Promise<void> | null = null;
const ensureCustomSymbolImport = (): Promise<void> => {
  if (_customSymbolImportPromise) return _customSymbolImportPromise;
  _customSymbolImportPromise = import('./custom-symbol-service').then((mod) => {
    _getCustomSymbolService = mod.getCustomSymbolService;
  });
  return _customSymbolImportPromise;
};
const isCustomSymbol = (symbol: string): boolean => {
  if (!_getCustomSymbolService) return false;
  return _getCustomSymbolService()?.isCustomSymbolSync(symbol) ?? false;
};
const getCustomComponentSymbols = (): Array<{ symbol: string; marketType: 'SPOT' | 'FUTURES' }> => {
  if (!_getCustomSymbolService) return [];
  return _getCustomSymbolService()?.getComponentSymbols() ?? [];
};

export interface PriceUpdate {
  symbol: string;
  price: number;
  timestamp: number;
  marketType: MarketType | null;
}

const MARKET_TYPE_BY_STREAM_MARKET = new Map<string, MarketType>([
  ['spot', 'SPOT'],
  ['usdm', 'FUTURES'],
]);
const UNLABELLED_STREAM_MARKET = 'unlabelled';
const PRICE_STREAM_NAME = 'aggTrade';

const connectionOf = (marketType: MarketType): WsKey =>
  getWsKeyForProductGroup(marketType === 'FUTURES' ? 'usdm' : 'spot', PRICE_STREAM_NAME);
const STREAMED_MARKET_TYPES = ['SPOT', 'FUTURES'] as const satisfies readonly MarketType[];

interface PriceSubscription {
  symbol: string;
  marketType: MarketType;
}

interface StreamRequestState {
  isConfirmed: boolean;
  requestedAt: number;
  requestCount: number;
  askedAfterRequestId: number;
  refusal?: unknown;
}

interface StreamRequest {
  method: string;
  params?: string[];
}

interface StreamAnswer {
  wsKey?: string;
  id?: number;
  code?: number;
  msg?: string;
  error?: unknown;
  request?: StreamRequest;
}

class PriceStreamClient extends WebsocketClient {
  lastRequestId = 0;

  protected override getNewRequestId(): number {
    this.lastRequestId = super.getNewRequestId();
    return this.lastRequestId;
  }
}

const subscriptionKey = ({ symbol, marketType }: PriceSubscription): string => `${marketType}:${symbol.toLowerCase()}`;

const priceTopicOf = ({ symbol }: PriceSubscription): string => `${symbol.toLowerCase()}@${PRICE_STREAM_NAME}`;

const marketTypeOfExecution = ({ marketType }: TradeExecution): MarketType =>
  marketType === 'FUTURES' ? 'FUTURES' : 'SPOT';

export interface TradeTick {
  symbol: string;
  price: number;
  quantity: number;
  timestamp: number;
  marketType: MarketType;
}

export type TradeTickHandler = (tick: TradeTick) => void;

const POSITION_CHECK_THROTTLE_MS = AUTO_TRADING_TIMING.POSITION_CHECK_THROTTLE_MS;
const SUBSCRIPTION_RECONCILE_INTERVAL_MS = AUTO_TRADING_TIMING.CHECK_INTERVAL_MS;
const LONGEST_PAUSE_BETWEEN_REQUESTS_MS = 5 * TIME_MS.MINUTE;
const EXECUTION_CACHE_TTL_MS = 10_000;

const pauseAfter = (requestCount: number): number =>
  Math.min(SUBSCRIPTION_RECONCILE_INTERVAL_MS * 2 ** (requestCount - 1), LONGEST_PAUSE_BETWEEN_REQUESTS_MS);

export class BinancePriceStreamService {
  private client: PriceStreamClient | null = null;
  private subscriptions: Map<string, PriceSubscription> = new Map();
  private requestStates: Map<string, StreamRequestState> = new Map();
  private openConnections: Set<string> = new Set();
  private symbolsWithFuturesTicks: Set<string> = new Set();
  private reconcileInProgress: Promise<void> | null = null;
  private needsChangedWhileReconciling = false;
  private reconnectTimeout: ReturnType<typeof setTimeout> | null = null;
  private isReconnecting = false;
  private subscriptionInterval: ReturnType<typeof setInterval> | null = null;
  private lastPositionCheck: Map<string, number> = new Map();
  private readonly reportedUntradedStreamMarkets = new Set<string>();
  private openExecutionsCache: Map<string, { executions: TradeExecution[]; timestamp: number }> = new Map();
  private priceObservers: Array<(update: PriceUpdate) => void> = [];
  private tradeTickObservers: TradeTickHandler[] = [];

  start(): void {
    if (this.client) {
      logger.warn('Binance price stream already running');
      return;
    }

    logger.trace('Starting Binance price stream service');

    this.client = new PriceStreamClient(
      { beautify: true, reconnectTimeout: WEBSOCKET_CONFIG.RECONNECT_DELAY_MS },
      silentWsLogger
    );

    this.client.on('message', (data) => {
      this.handleMessage(data);
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (this.client as any).on('error', (error: unknown) => {
      logger.error({
        error: serializeError(error),
      }, 'Binance WebSocket error');
    });

    this.client.on('response', (answer) => {
      this.handleStreamAnswer(answer as StreamAnswer);
    });

    this.client.on('exception', (answer) => {
      this.handleStreamAnswer(answer as StreamAnswer);
    });

    this.client.on('open', (data) => {
      this.noteConnectionOpened(data?.wsKey);
      logger.info({ wsKey: data?.wsKey }, 'Binance WebSocket connection opened');
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (this.client as any).on('close', () => {
      logger.warn('Binance WebSocket connection closed');
    });

    this.client.on('reconnecting', (data) => {
      this.openConnections.delete(data?.wsKey);
      logger.info({ wsKey: data?.wsKey }, 'Binance WebSocket reconnecting...');
      if (data?.wsKey === connectionOf('FUTURES')) this.symbolsWithFuturesTicks.clear();
    });

    this.client.on('reconnected', (data) => {
      this.noteConnectionOpened(data?.wsKey);
      if (this.isReconnecting) {
        logger.trace('Ignoring duplicate reconnected event');
        return;
      }
      this.isReconnecting = true;
      logger.info({
        subscriptions: Array.from(this.subscriptions.keys()),
      }, 'Binance WebSocket reconnected - resubscribing');
      this.requestStreams('subscribe', Array.from(this.subscriptions.values()));
      setTimeout(() => {
        this.isReconnecting = false;
      }, 2000);
    });

    void this.reconcileSubscriptions();

    this.subscriptionInterval = setInterval(() => {
      void this.reconcileSubscriptions();
    }, SUBSCRIPTION_RECONCILE_INTERVAL_MS);
  }

  stop(): void {
    if (this.subscriptionInterval) {
      clearInterval(this.subscriptionInterval);
      this.subscriptionInterval = null;
    }

    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }

    if (this.client) {
      this.client.closeAll(true);
      this.client = null;
      this.subscriptions.clear();
      this.requestStates.clear();
      this.openConnections.clear();
      this.symbolsWithFuturesTicks.clear();
      this.lastPositionCheck.clear();
      this.openExecutionsCache.clear();
      logger.info('Binance price stream service stopped');
    }
  }

  private handleMessage(data: unknown): void {
    try {
      if (typeof data !== 'object' || data === null) {
        return;
      }

      const message = data as Record<string, unknown>;
      const eventType = message['eventType'] ?? message['e'];

      if (eventType === 'aggTrade' || eventType === 'trade') {
        const symbol = (message['symbol'] ?? message['s']) as string;
        if (!symbol) return;

        const priceValue = message['price'] ?? message['p'];
        const price = typeof priceValue === 'number'
          ? priceValue
          : typeof priceValue === 'string'
            ? parseFloat(priceValue)
            : NaN;

        if (isNaN(price) || price <= 0) return;

        const timestamp = (message['tradeTime'] ?? message['T'] ?? Date.now()) as number;

        const quantityValue = message['quantity'] ?? message['q'];
        const quantity = typeof quantityValue === 'number'
          ? quantityValue
          : typeof quantityValue === 'string'
            ? parseFloat(quantityValue)
            : 0;

        if (this.tradeTickObservers.length > 0 && !isNaN(quantity)) {
          const tick: TradeTick = {
            symbol,
            price,
            quantity,
            timestamp,
            marketType: 'FUTURES',
          };
          for (const observer of this.tradeTickObservers) {
            try {
              observer(tick);
            } catch (err) {
              logger.warn({ error: serializeError(err) }, 'tradeTick observer error');
            }
          }
        }

        void this.processPriceUpdate({
          symbol,
          price,
          timestamp,
          marketType: this.marketTypeOfStreamMessage(message),
        });
      }
    } catch (error) {
      logger.error({
        error: serializeError(error),
      }, 'Error handling Binance message');
    }
  }

  public onPriceUpdate(handler: (update: PriceUpdate) => void): () => void {
    this.priceObservers.push(handler);
    return () => {
      const idx = this.priceObservers.indexOf(handler);
      if (idx >= 0) this.priceObservers.splice(idx, 1);
    };
  }

  public onTradeTick(handler: TradeTickHandler): () => void {
    this.tradeTickObservers.push(handler);
    return () => {
      const idx = this.tradeTickObservers.indexOf(handler);
      if (idx >= 0) this.tradeTickObservers.splice(idx, 1);
    };
  }

  private async processPriceUpdate(update: PriceUpdate): Promise<void> {
    try {
      this.noteFuturesTick(update);

      const wsService = getWebSocketService();
      if (wsService && this.isPriceForRenderer(update)) {
        wsService.emitPriceUpdate(update.symbol, update.price, update.timestamp);
      }

      for (const observer of this.priceObservers) {
        try {
          observer(update);
        } catch (err) {
          logger.warn({ error: err }, 'Price observer error');
        }
      }

      const { marketType } = update;
      if (!marketType) return;

      const now = Date.now();
      const checkedMarket = subscriptionKey({ symbol: update.symbol, marketType });
      const lastCheck = this.lastPositionCheck.get(checkedMarket) ?? 0;
      if (now - lastCheck < POSITION_CHECK_THROTTLE_MS) {
        return;
      }
      this.lastPositionCheck.set(checkedMarket, now);

      void positionMonitorService.updatePrice({ symbol: update.symbol, marketType, price: update.price });

      const openExecutions = await this.getOpenExecutionsForSymbol(update.symbol);
      const executionsOnTickMarket = openExecutions.filter((execution) => marketTypeOfExecution(execution) === marketType);
      if (executionsOnTickMarket.length === 0) return;

      const groups = positionMonitorService.groupExecutionsByPosition(executionsOnTickMarket);

      for (const [groupKey, groupExecutions] of groups) {
        try {
          await positionMonitorService.checkPositionGroupByPrice(groupExecutions, update.price);
        } catch (error) {
          logger.error({
            groupKey,
            price: update.price,
            error: serializeError(error),
          }, 'Error checking a position group on a price update');
        }
      }
    } catch (error) {
      logger.error({
        symbol: update.symbol,
        price: update.price,
        error: serializeError(error),
      }, 'Error processing price update');
    }
  }

  private noteFuturesTick({ symbol, marketType }: PriceUpdate): void {
    if (marketType !== 'FUTURES') return;
    if (!this.subscriptions.has(subscriptionKey({ symbol, marketType }))) return;
    this.symbolsWithFuturesTicks.add(symbol.toLowerCase());
  }

  private isPriceForRenderer({ symbol, marketType }: PriceUpdate): boolean {
    return marketType !== 'SPOT' || !this.symbolsWithFuturesTicks.has(symbol.toLowerCase());
  }

  private marketTypeOfStreamMessage(message: Record<string, unknown>): MarketType | null {
    const streamMarket = typeof message['wsMarket'] === 'string' ? message['wsMarket'] : UNLABELLED_STREAM_MARKET;
    const marketType = MARKET_TYPE_BY_STREAM_MARKET.get(streamMarket);
    if (marketType) return marketType;
    if (this.reportedUntradedStreamMarkets.has(streamMarket)) return null;

    this.reportedUntradedStreamMarkets.add(streamMarket);
    logger.warn({ wsMarket: streamMarket }, 'Price tick from a market the app does not trade: no price row is written for it');
    return null;
  }

  private async getOpenExecutionsForSymbol(symbol: string): Promise<TradeExecution[]> {
    const cached = this.openExecutionsCache.get(symbol);
    if (cached && Date.now() - cached.timestamp < EXECUTION_CACHE_TTL_MS) {
      return cached.executions;
    }

    const executions = await db
      .select()
      .from(tradeExecutions)
      .where(and(
        eq(tradeExecutions.symbol, symbol),
        eq(tradeExecutions.status, 'open')
      ));

    this.openExecutionsCache.set(symbol, { executions, timestamp: Date.now() });
    return executions;
  }

  public invalidateExecutionCache(symbol?: string): void {
    if (symbol) {
      this.openExecutionsCache.delete(symbol);
    } else {
      this.openExecutionsCache.clear();
    }
  }

  public reconcileSubscriptions(): Promise<void> {
    if (this.reconcileInProgress) {
      this.needsChangedWhileReconciling = true;
      return this.reconcileInProgress;
    }

    this.reconcileInProgress = this.reconcileUntilNeedsSettle().finally(() => {
      this.reconcileInProgress = null;
    });
    return this.reconcileInProgress;
  }

  private async reconcileUntilNeedsSettle(): Promise<void> {
    do {
      this.needsChangedWhileReconciling = false;
      await this.reconcileOnce();
    } while (this.needsChangedWhileReconciling);
  }

  private async reconcileOnce(): Promise<void> {
    try {
      const needed = await this.neededSubscriptions();
      const released = Array.from(this.subscriptions.values())
        .filter((subscription) => !needed.has(subscriptionKey(subscription)));

      const removed = this.unsubscribe(released);
      const added = this.subscribe(Array.from(needed.values()));
      if (added.length === 0 && removed.length === 0) return;

      logger.trace({
        added: added.map(subscriptionKey),
        removed: removed.map(subscriptionKey),
        totalSubscribed: this.subscriptions.size,
      }, 'Price stream subscriptions reconciled');
    } catch (error) {
      logger.error({
        error: serializeError(error),
      }, 'Error reconciling price-stream subscriptions');
    }
  }

  private async neededSubscriptions(): Promise<Map<string, PriceSubscription>> {
    await ensureCustomSymbolImport();
    const openExecutions = await db
      .select()
      .from(tradeExecutions)
      .where(inArray(tradeExecutions.status, ['open', 'pending']));

    const positions = openExecutions.map((execution): PriceSubscription => ({
      symbol: execution.symbol,
      marketType: marketTypeOfExecution(execution),
    }));
    const watchedByRenderer = (getWebSocketService()?.getActiveRooms(ROOM_PREFIXES.prices) ?? [])
      .map((symbol): PriceSubscription => ({ symbol, marketType: 'FUTURES' }));
    const listedOnBinance = [...positions, ...watchedByRenderer].filter(({ symbol }) => !isCustomSymbol(symbol));

    return new Map(
      [...listedOnBinance, ...getCustomComponentSymbols()]
        .map((subscription) => [subscriptionKey(subscription), subscription]),
    );
  }

  private subscribe(wanted: PriceSubscription[]): PriceSubscription[] {
    if (!this.client) return [];

    const requested = wanted.filter((subscription) => this.needsRequest(subscription));
    this.warnAboutUnconfirmed(requested);
    for (const subscription of requested) {
      const key = subscriptionKey(subscription);
      const requestCount = (this.requestStates.get(key)?.requestCount ?? 0) + 1;
      this.subscriptions.set(key, subscription);
      this.requestStates.set(key, { isConfirmed: false, requestedAt: Date.now(), requestCount, askedAfterRequestId: this.client?.lastRequestId ?? 0 });
    }
    this.requestStreams('subscribe', requested);
    return requested;
  }

  private needsRequest(subscription: PriceSubscription): boolean {
    const state = this.requestStates.get(subscriptionKey(subscription));
    if (!state) return true;
    if (state.isConfirmed || !this.openConnections.has(connectionOf(subscription.marketType))) return false;
    return Date.now() - state.requestedAt >= pauseAfter(state.requestCount);
  }

  private warnAboutUnconfirmed(requested: PriceSubscription[]): void {
    for (const { symbol, marketType } of requested) {
      const state = this.requestStates.get(subscriptionKey({ symbol, marketType }));
      if (!state) continue;
      logger.warn({
        symbol,
        marketType,
        requestCount: state.requestCount,
        refusal: state.refusal ?? 'no answer',
      }, 'Price stream not confirmed by the exchange, asking again');
    }
  }

  private noteConnectionOpened(connection: string | undefined): void {
    if (!connection) return;

    this.openConnections.add(connection);
    for (const [key, { marketType }] of this.subscriptions) {
      if (connectionOf(marketType) !== connection) continue;
      this.requestStates.set(key, { isConfirmed: false, requestedAt: Date.now(), requestCount: 1, askedAfterRequestId: this.client?.lastRequestId ?? 0 });
    }
  }

  private handleStreamAnswer(answer: StreamAnswer): void {
    const marketType = STREAMED_MARKET_TYPES.find((market) => connectionOf(market) === answer.wsKey);
    if (!marketType || answer.id === undefined) return;

    const request = answer.request ?? this.requestAnsweredBy(connectionOf(marketType), answer.id);
    if (request?.method !== 'SUBSCRIBE') return;

    const refusal = answer.error ?? (answer.code === undefined ? undefined : { code: answer.code, msg: answer.msg });
    for (const [key, subscription] of this.subscriptions) {
      if (subscription.marketType !== marketType || !request.params?.includes(priceTopicOf(subscription))) continue;
      const state = this.requestStates.get(key);
      if (!state || answer.id <= state.askedAfterRequestId) continue;
      this.requestStates.set(key, { ...state, isConfirmed: refusal === undefined, refusal });
    }
  }

  private requestAnsweredBy(connection: WsKey, id: number): StreamRequest | undefined {
    return this.client?.getCachedMidFlightRequest(connection, String(id)) as StreamRequest | undefined;
  }

  private unsubscribe(released: PriceSubscription[]): PriceSubscription[] {
    if (!this.client) return [];

    const removed = released.filter((subscription) => this.subscriptions.has(subscriptionKey(subscription)));
    for (const subscription of removed) {
      const key = subscriptionKey(subscription);
      this.subscriptions.delete(key);
      this.requestStates.delete(key);
      this.lastPositionCheck.delete(key);
      if (subscription.marketType === 'FUTURES') this.symbolsWithFuturesTicks.delete(subscription.symbol.toLowerCase());
    }
    this.requestStreams('unsubscribe', removed);
    return removed;
  }

  private requestStreams(operation: 'subscribe' | 'unsubscribe', subscriptions: PriceSubscription[]): void {
    if (!this.client) return;

    for (const marketType of STREAMED_MARKET_TYPES) {
      const topics = subscriptions
        .filter((subscription) => subscription.marketType === marketType)
        .map(priceTopicOf);
      if (topics.length === 0) continue;

      this.client[operation](topics, connectionOf(marketType)).catch((error: unknown) => {
        logger.error({
          operation,
          marketType,
          topics,
          error: serializeError(error),
        }, 'Price stream request failed');
      });
    }
  }

  public subscribeSymbol(symbol: string, marketType: MarketType = 'FUTURES'): void {
    this.subscribe([{ symbol, marketType }]);
  }

  public unsubscribeSymbol(symbol: string, marketType: MarketType = 'FUTURES'): void {
    this.unsubscribe([{ symbol, marketType }]);
  }

  public getSubscribedSymbols(): string[] {
    return Array.from(new Set(Array.from(this.subscriptions.values(), ({ symbol }) => symbol.toLowerCase())));
  }
}

export const binancePriceStreamService = new BinancePriceStreamService();
