import type { PositionSide, StreamReconnectedPayload } from '@marketmind/types';
import type { USDMClient} from 'binance';
import { WebsocketClient } from 'binance';
import type { WsKey } from 'binance/lib/util/websockets/websocket-util';
import { eq } from 'drizzle-orm';
import { db } from '../../db';
import { wallets, type Wallet } from '../../db/schema';
import { silentWsLogger } from './binance-client';
import { guardBinanceCall } from './binance-api-cache';
import { createBinanceFuturesClient, isPaperWallet, getWalletType } from './binance-futures-client';
import { decryptApiKey } from '../account/encryption';
import { logBinanceEvent } from './binance-event-logger';
import { logger, serializeError } from '../../logging/logger';
import { cancelSizesToConfirm } from '../user-stream/size-to-confirm';
import { getWebSocketService } from '../websocket';
import type { PositionMergeOptions, PositionSyncOptions, UserStreamContext } from '../user-stream/types';
import { dispatchUserEvent } from '../user-stream/dispatch-user-event';
import { mergeIntoPosition } from '../user-stream/merge-into-position';
import { PyramidLock } from '../user-stream/pyramid-lock';
import { syncAfterReconnect } from '../user-stream/sync-after-reconnect';
import { syncPositionWithExchange } from '../user-stream/sync-position-from-exchange';
import { UserStreamHealth, type WalletHealthSnapshot, type WalletHealthState } from '../user-stream/user-stream-health';
import { asStreamMessage, textIn } from './stream-message';
import { verifyAlgoFillProcessed as verifyAlgoFillProcessedFn, closeResidualPosition as closeResidualPositionFn } from '../user-stream/position-lifecycle';
import { cancelPendingEntryOrders as cancelPendingEntryOrdersFn } from '../user-stream/cancel-pending-entries';
import { withProtectionTurn } from '../protection/protection-turn';
import { createProtectionResizeScheduler, executeDebouncedSlTpUpdate, type ProtectionResizeOptions, type ProtectionResizeRun } from '../user-stream/debounced-sltp-update';
import { waitForEntryPlacement } from '../user-stream/entry-placement';
import { linkProtectionLeftUnlinked } from '../user-stream/unlinked-protection';

const SUBSCRIPTION_BOUND_MS = 30_000;
const SUBSCRIPTION_SWEEP_INTERVAL_MS = 60_000;
const LOGGED_RESPONSE_LENGTH = 500;

const startSubscriptionBound = (): { passed: Promise<undefined>; clear: () => void } => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const passed = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), SUBSCRIPTION_BOUND_MS);
  });
  return { passed, clear: () => clearTimeout(timer) };
};

export class BinanceFuturesUserStreamService implements UserStreamContext {
  connections = new Map<string, { wsClient: WebsocketClient; apiClient: USDMClient }>();
  private walletsBeingSubscribed = new Set<string>();
  private releasedClients = new WeakSet<WebsocketClient>();
  private restCallsOfClient = new WeakMap<WebsocketClient, AbortController>();
  private isRunning = false;
  private walletSubscriptionInterval: ReturnType<typeof setInterval> | null = null;
  private walletHealth = new Map<string, WalletHealthState>();
  private readonly health = new UserStreamHealth(this.walletHealth);
  private readonly pyramidLock = new PyramidLock();
  private protectionResizeScheduler = createProtectionResizeScheduler(
    (...resize) => this.resizeProtection(...resize),
    (executionId) => waitForEntryPlacement(executionId),
  );
  recentAlgoEntrySymbols = new Map<string, number>();
  private walletCache = new Map<string, { wallet: Wallet; cachedAt: number }>();

  private static readonly WALLET_CACHE_TTL_MS = 60_000;

  async getCachedWallet(walletId: string): Promise<Wallet | null> {
    const cached = this.walletCache.get(walletId);
    if (cached && Date.now() - cached.cachedAt < BinanceFuturesUserStreamService.WALLET_CACHE_TTL_MS) return cached.wallet;
    const [walletRow] = await db.select().from(wallets).where(eq(wallets.id, walletId)).limit(1);
    if (walletRow) this.walletCache.set(walletId, { wallet: walletRow, cachedAt: Date.now() });
    return walletRow ?? null;
  }

  invalidateWalletCache(walletId: string): void {
    this.walletCache.delete(walletId);
  }

  withPyramidLock<T>(walletId: string, symbol: string, fn: () => Promise<T>): Promise<T> {
    return this.pyramidLock.run(`${walletId}:${symbol}`, fn);
  }

  shutdown(): void {
    this.protectionResizeScheduler.cancelAll();
    cancelSizesToConfirm();
    this.pyramidLock.clear();
    this.walletCache.clear();
  }

  scheduleDebouncedSlTpUpdate(executionId: string, walletId: string, symbol: string, options?: ProtectionResizeOptions): void {
    this.protectionResizeScheduler.schedule(executionId, walletId, symbol, options);
  }

  private async resizeProtection(...[executionId, walletId, symbol, legPrices, legs]: Parameters<ProtectionResizeRun>): ReturnType<ProtectionResizeRun> {
    return this.withPyramidLock(walletId, symbol, () =>
      withProtectionTurn(executionId, async () => {
        const refusals = await linkProtectionLeftUnlinked(this, executionId);
        if (refusals.length > 0) return { executionOpen: true, stopLoss: 'REFUSED', takeProfit: 'REFUSED', refusals };
        return executeDebouncedSlTpUpdate(this, executionId, walletId, symbol, legPrices, legs);
      }));
  }

  async mergeIntoExistingPosition(
    walletId: string,
    symbol: string,
    existingExecId: string,
    addedQty: number,
    addedPrice: number,
    deleteExecId?: string,
    logContext?: string,
    options: PositionMergeOptions = {}
  ): Promise<boolean> {
    return mergeIntoPosition(this, {
      ...options,
      walletId,
      symbol,
      executionId: existingExecId,
      addedQuantity: addedQty,
      addedPrice,
      deleteExecId,
      logContext,
    });
  }

  async syncPositionFromExchange(walletId: string, symbol: string, executionId: string, logContext: string, options: PositionSyncOptions = {}): Promise<boolean> {
    return syncPositionWithExchange(this, { ...options, walletId, symbol, executionId, logContext });
  }

  async cancelPendingEntryOrders(walletId: string, symbol: string, closedExecutionId: string): Promise<void> {
    return cancelPendingEntryOrdersFn(this, walletId, symbol, closedExecutionId);
  }

  async closeResidualPosition(walletId: string, symbol: string, executionId: string): Promise<void> {
    return closeResidualPositionFn(this, walletId, symbol, executionId);
  }

  async verifyAlgoFillProcessed(walletId: string, executionId: string, symbol: string, side: PositionSide, openedAt: number, exitReason: string): Promise<void> {
    return verifyAlgoFillProcessedFn(this, walletId, executionId, symbol, side, openedAt, exitReason);
  }

  async start(): Promise<void> {
    if (this.isRunning) return;
    this.isRunning = true;

    logger.trace('[FuturesUserStream] Starting Binance Futures User Stream service');
    await this.subscribeAllActiveWallets();

    this.walletSubscriptionInterval = setInterval(() => {
      void this.subscribeAllActiveWallets();
    }, SUBSCRIPTION_SWEEP_INTERVAL_MS);

    this.health.startWatchdog();
  }

  stop(): void {
    this.isRunning = false;

    if (this.walletSubscriptionInterval) {
      clearInterval(this.walletSubscriptionInterval);
      this.walletSubscriptionInterval = null;
    }

    this.health.stopWatchdog();

    for (const [walletId, connection] of this.connections) {
      this.releaseClient(connection.wsClient);
      this.connections.delete(walletId);
    }
    this.walletHealth.clear();

    this.shutdown();
    logger.info('[FuturesUserStream] Service stopped');
  }

  private async subscribeAllActiveWallets(): Promise<void> {
    try {
      const allWallets = await db.select().from(wallets);

      const futuresWallets = allWallets.filter(
        (w) =>
          !isPaperWallet(w) &&
          w.apiKeyEncrypted &&
          w.apiSecretEncrypted &&
          w.marketType === 'FUTURES'
      );

      for (const wallet of futuresWallets) {
        if (!this.connections.has(wallet.id)) {
          await this.subscribeWallet(wallet);
        }
      }
    } catch (error) {
      logger.error(
        { error: serializeError(error) },
        '[FuturesUserStream] Error subscribing active wallets'
      );
    }
  }

  async subscribeWallet(wallet: Wallet): Promise<void> {
    if (isPaperWallet(wallet)) {
      logger.warn({ walletId: wallet.id }, '[FuturesUserStream] Skipping subscribe — paper wallet');
      return;
    }

    if (this.connections.has(wallet.id)) {
      logger.warn({ walletId: wallet.id }, '[FuturesUserStream] Skipping subscribe — wallet already connected');
      return;
    }
    if (this.walletsBeingSubscribed.has(wallet.id)) {
      logger.warn({ walletId: wallet.id }, '[FuturesUserStream] Skipping subscribe — another subscription of this wallet is in progress');
      return;
    }
    logger.warn({ walletId: wallet.id, marketType: wallet.marketType, exchange: wallet.exchange }, '[FuturesUserStream] subscribeWallet starting');

    this.walletsBeingSubscribed.add(wallet.id);
    const bound = startSubscriptionBound();
    try {
      const apiClient = createBinanceFuturesClient(wallet);

      const positionMode = await Promise.race([guardBinanceCall(() => apiClient.getCurrentPositionMode()), bound.passed]);
      if (!positionMode) {
        logger.error(
          { walletId: wallet.id, boundMs: SUBSCRIPTION_BOUND_MS },
          '[FuturesUserStream] Position mode did not answer in time — wallet left unsubscribed for the next subscription sweep'
        );
        return;
      }
      if (positionMode.dualSidePosition) {
        logger.error(
          { walletId: wallet.id },
          '[FuturesUserStream] Wallet is in hedge mode — MarketMind only supports one-way mode. Refusing to subscribe.'
        );
        return;
      }

      const walletType = getWalletType(wallet);

      const apiKey = decryptApiKey(wallet.apiKeyEncrypted);
      const apiSecret = decryptApiKey(wallet.apiSecretEncrypted);

      const restCalls = new AbortController();
      const wsClient = new WebsocketClient(
        { api_key: apiKey, api_secret: apiSecret, beautify: true, testnet: walletType === 'testnet', requestOptions: { signal: restCalls.signal } },
        silentWsLogger
      );
      this.restCallsOfClient.set(wsClient, restCalls);

      const whileInUse = <StreamEvent>(listener: (event: StreamEvent) => void) => (event: StreamEvent): void => {
        if (this.releasedClients.has(wsClient)) {
          wsClient.closeAll(true);
          return;
        }
        listener(event);
      };

      wsClient.on('message', whileInUse((data) => {
        this.handleUserDataMessage(wallet.id, data);
      }));

      wsClient.on('exception', whileInUse((error) => {
        logger.error(
          {
            walletId: wallet.id,
            error: serializeError(error),
          },
          '[FuturesUserStream] WebSocket exception'
        );
      }));

      wsClient.on('open', whileInUse((ctx) => {
        this.health.endSilence(wallet.id);
        logger.warn({ walletId: wallet.id, wsKey: (ctx as { wsKey?: string } | undefined)?.wsKey }, '[FuturesUserStream] Socket open');
      }));

      wsClient.on('reconnecting', whileInUse(() => {
        this.health.noteConnectionLoss(wallet.id);
        logger.warn({ walletId: wallet.id }, '[FuturesUserStream] SDK reconnecting');
      }));

      wsClient.on('close', whileInUse((ctx) => {
        logger.warn({ walletId: wallet.id, wsKey: (ctx as { wsKey?: string } | undefined)?.wsKey }, '[FuturesUserStream] Socket close');
      }));

      wsClient.on('response', whileInUse((response) => {
        logger.warn({ walletId: wallet.id, response: JSON.stringify(response).slice(0, LOGGED_RESPONSE_LENGTH) }, '[FuturesUserStream] SDK response');
      }));

      wsClient.on('reconnected', whileInUse(() => {
        const reason = this.health.takeReconnectReason(wallet.id);
        this.health.endSilence(wallet.id);
        const down = this.health.endConnectionLoss(wallet.id);
        logger.info({ walletId: wallet.id }, '[FuturesUserStream] Reconnected - triggering full sync');

        void this.settleAfterReconnect(wallet.id, { source: 'user', reason, ...(down ? { down } : {}) });
      }));

      const wsKey: WsKey = walletType === 'testnet' ? 'usdmTestnetPrivate' : 'usdmPrivate';
      if (!(await this.openUserDataStream(wsClient, wsKey, bound.passed))) {
        logger.error(
          { walletId: wallet.id, walletType },
          '[FuturesUserStream] User data stream did not come up — wallet left unsubscribed for the next subscription sweep'
        );
        return;
      }

      this.connections.set(wallet.id, { wsClient, apiClient });
      this.health.track(wallet.id);

      logger.warn({ walletId: wallet.id, walletType }, '[FuturesUserStream] Subscribed successfully');

      await this.closeStreamIfWalletWasDeleted(wallet.id);
    } catch (error) {
      logger.error(
        {
          walletId: wallet.id,
          error: serializeError(error),
        },
        '[FuturesUserStream] Failed to subscribe'
      );
    } finally {
      bound.clear();
      this.walletsBeingSubscribed.delete(wallet.id);
    }
  }

  private async openUserDataStream(wsClient: WebsocketClient, wsKey: WsKey, boundPassed: Promise<undefined>): Promise<boolean> {
    const firstAttemptFailed = new Promise<undefined>((resolve) => {
      wsClient.on('reconnecting', () => resolve(undefined));
    });

    try {
      const userDataStream = await Promise.race([wsClient.subscribeUsdFuturesUserDataStream(wsKey), firstAttemptFailed, boundPassed]);
      if (userDataStream) return true;
    } catch (error) {
      this.releaseClient(wsClient);
      throw error;
    }

    this.releaseClient(wsClient);
    return false;
  }

  private async settleAfterReconnect(walletId: string, reconnected: StreamReconnectedPayload): Promise<void> {
    await syncAfterReconnect(this, walletId);
    getWebSocketService()?.emitStreamReconnected(walletId, reconnected);
  }

  private releaseClient(wsClient: WebsocketClient): void {
    this.releasedClients.add(wsClient);
    wsClient.closeAll(true);
    this.restCallsOfClient.get(wsClient)?.abort();
  }

  private async closeStreamIfWalletWasDeleted(walletId: string): Promise<void> {
    this.invalidateWalletCache(walletId);
    if (await this.getCachedWallet(walletId)) return;

    this.unsubscribeWallet(walletId);
    logger.warn({ walletId }, '[FuturesUserStream] Wallet deleted while its stream was being subscribed — stream closed');
  }

  private firstMessageLoggedFor = new Set<string>();

  private handleUserDataMessage(walletId: string, data: unknown): void {
    try {
      this.health.noteMessage(walletId);
      const message = asStreamMessage(data);
      if (!message) return;

      const eventType = textIn(message, 'e') ?? '';

      if (!this.firstMessageLoggedFor.has(walletId)) {
        this.firstMessageLoggedFor.add(walletId);
        logger.warn({ walletId, eventType }, '[FuturesUserStream] First WS event received');
      }

      logBinanceEvent(walletId, 'usdm', message);

      if (eventType === 'listenKeyExpired') {
        logger.warn({ walletId }, '[FuturesUserStream] Listen key expired - the SDK reconnects with a fresh one');
        this.health.markListenKeyExpired(walletId);
        return;
      }
      dispatchUserEvent({ ctx: this, walletId, eventType, message });
    } catch (error) {
      logger.error(
        {
          walletId,
          error: serializeError(error),
        },
        '[FuturesUserStream] Error handling message'
      );
    }
  }

  unsubscribeWallet(walletId: string): void {
    const connection = this.connections.get(walletId);
    if (connection) {
      this.releaseClient(connection.wsClient);
      this.connections.delete(walletId);
      this.walletHealth.delete(walletId);
      logger.info({ walletId }, '[FuturesUserStream] Unsubscribed');
    }
  }

  isWalletSubscribed(walletId: string): boolean {
    return this.connections.has(walletId);
  }

  getHealthSnapshot(): WalletHealthSnapshot[] {
    return this.health.snapshot();
  }
}

export const binanceFuturesUserStreamService = new BinanceFuturesUserStreamService();
