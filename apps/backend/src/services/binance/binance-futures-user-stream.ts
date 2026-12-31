import type { PositionSide, StreamReconnectedPayload } from '@marketmind/types';
import type { USDMClient} from 'binance';
import { WebsocketClient } from 'binance';
import type { WsKey } from 'binance/lib/util/websockets/websocket-util';
import { and, eq, ne } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, wallets, type Wallet } from '../../db/schema';
import { silentWsLogger } from './binance-client';
import { guardBinanceCall } from './binance-api-cache';
import { createBinanceFuturesClient, isPaperWallet, getWalletType, getPosition } from './binance-futures-client';
import { decryptApiKey } from '../account/encryption';
import { logBinanceEvent } from './binance-event-logger';
import { logger, serializeError } from '../../logging/logger';
import { withinReadLimit } from './bounded-exchange-call';
import { mergeSizes, type PositionSize } from '../user-stream/merged-size';
import { cancelSizesToConfirm, confirmSizeLater } from '../user-stream/size-to-confirm';
import { positionSyncService } from '../position-sync/position-sync';
import { broadcastStoredExecution } from '../executions/stored-execution-broadcast';
import { getWebSocketService } from '../websocket';
import type {
  FuturesAccountUpdate,
  FuturesOrderUpdate,
  FuturesMarginCall,
  FuturesAccountConfigUpdate,
  FuturesAlgoOrderUpdate,
  FuturesConditionalOrderReject,
  PositionMergeOptions,
  PositionSyncOptions,
  ProtectionResize,
  UserStreamContext,
} from '../user-stream/types';
import { handleOrderUpdate as handleOrderUpdateFn } from '../user-stream/handle-order-update';
import { handleAlgoOrderUpdate as handleAlgoOrderUpdateFn } from '../user-stream/handle-algo-update';
import { verifyAlgoFillProcessed as verifyAlgoFillProcessedFn, closeResidualPosition as closeResidualPositionFn } from '../user-stream/position-lifecycle';
import { handleAccountUpdate as handleAccountUpdateFn, handleMarginCall as handleMarginCallFn, handleConfigUpdate as handleConfigUpdateFn, handleConditionalOrderReject as handleConditionalOrderRejectFn, cancelPendingEntryOrders as cancelPendingEntryOrdersFn } from '../user-stream/handle-account-events';
import { withProtectionTurn } from '../protection/protection-turn';
import { createProtectionResizeScheduler, executeDebouncedSlTpUpdate, type ProtectionResizeOptions, type ProtectionResizeRun } from '../user-stream/debounced-sltp-update';
import { waitForEntryPlacement } from '../user-stream/entry-placement';
import { linkProtectionLeftUnlinked } from '../user-stream/unlinked-protection';
import { emitPositionPyramidedToast } from '../user-stream/emit-position-toast';

interface WalletHealthState {
  lastMessageAt: number;
  lastReconnectAt: number;
  healthStatus: 'healthy' | 'degraded';
  listenKeyExpired: boolean;
  connectionLostAt: number | null;
}

const RESIZES_PROTECTION: Record<ProtectionResize, (quantityChanged: boolean) => boolean> = {
  ON_ANY_CHANGE: () => true,
  ON_QUANTITY_CHANGE: (quantityChanged) => quantityChanged,
  NEVER: () => false,
};

const SUBSCRIPTION_BOUND_MS = 30_000;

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
  private healthCheckInterval: ReturnType<typeof setInterval> | null = null;
  private walletHealth = new Map<string, WalletHealthState>();
  private pyramidQueues = new Map<string, { resolve: () => void; timer: ReturnType<typeof setTimeout> }[]>();
  private pyramidActive = new Set<string>();
  private protectionResizeScheduler = createProtectionResizeScheduler(
    (...resize) => this.resizeProtection(...resize),
    (executionId) => waitForEntryPlacement(executionId),
  );
  recentAlgoEntrySymbols = new Map<string, number>();
  private walletCache = new Map<string, { wallet: Wallet; cachedAt: number }>();

  private static readonly PYRAMID_LOCK_TIMEOUT_MS = 30_000;
  private static readonly WALLET_CACHE_TTL_MS = 60_000;
  private static readonly HEALTH_CHECK_INTERVAL_MS = 60_000;
  // Binance's user-data stream is event-driven, NOT a heartbeat — it
  // only emits when account state changes. The SDK's internal heartbeat
  // (pingInterval=10s + pongTimeout=5s + reconnectTimeout=500ms) is the
  // authoritative liveness signal: when the socket genuinely dies, the
  // SDK closes + reconnects within ~15s and fires our `'reconnected'`
  // listener, which triggers the post-reconnect REST sync (positions,
  // orders, income). A forced reconnect from *our side* based on
  // `silenceMs > threshold` is harmful: idle wallets produce no events
  // for hours of normal operation, so the threshold fires falsely and
  // each unsubscribe → 500ms wait → resubscribe creates a ~1-3s window
  // where a real ORDER_TRADE_UPDATE / ACCOUNT_UPDATE *can* arrive and
  // be lost. The user then sees the operation "only fire via reconcile,
  // never on the spot". Production logs proved this: 15,450 forced
  // reconnects in a single day vs. 0 genuine SDK auto-reconnects.
  // We keep STALE_THRESHOLD_MS only for the renderer's UI health dot —
  // it never forces a reconnect.
  private static readonly STALE_THRESHOLD_MS = 1_800_000;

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

  async withPyramidLock<T>(walletId: string, symbol: string, fn: () => Promise<T>): Promise<T> {
    const key = `${walletId}:${symbol}`;

    if (this.pyramidActive.has(key)) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          const queue = this.pyramidQueues.get(key);
          if (queue) {
            const idx = queue.findIndex(item => item.resolve === resolve);
            if (idx !== -1) queue.splice(idx, 1);
            if (queue.length === 0) this.pyramidQueues.delete(key);
          }
          resolve();
        }, BinanceFuturesUserStreamService.PYRAMID_LOCK_TIMEOUT_MS);

        const queue = this.pyramidQueues.get(key) ?? [];
        queue.push({ resolve, timer });
        this.pyramidQueues.set(key, queue);
      });
    }

    this.pyramidActive.add(key);
    try {
      return await fn();
    } finally {
      this.pyramidActive.delete(key);
      const queue = this.pyramidQueues.get(key);
      if (queue && queue.length > 0) {
        const next = queue.shift()!;
        clearTimeout(next.timer);
        if (queue.length === 0) this.pyramidQueues.delete(key);
        next.resolve();
      }
    }
  }

  shutdown(): void {
    this.protectionResizeScheduler.cancelAll();
    cancelSizesToConfirm();
    this.pyramidQueues.clear();
    this.pyramidActive.clear();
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
    { announcedQuantity = addedQty, trackedFill, mayBeCountedAlready = false }: PositionMergeOptions = {}
  ): Promise<boolean> {
    const [freshExec] = await db.select().from(tradeExecutions).where(eq(tradeExecutions.id, existingExecId)).limit(1);
    if (!freshExec) return false;

    // ⚠️ Authoritative qty / entryPrice come from the exchange — NOT from
    // additive math (`existingQty + addedQty`). The three WS events of a
    // pyramid fill (TRADE_LITE, ACCOUNT_UPDATE, ORDER_TRADE_UPDATE) arrive
    // in the same WS frame and dispatch via `void` (parallel). If
    // `handle-account-events`' syncPositionsFromAccountUpdate wins the
    // race, it already wrote `quantity = exchangeAbsQty` (the POST-fill
    // size) before this handler runs. Re-reading `freshExec.quantity`
    // here and adding `addedQty` then double-counts the fill (e.g.
    // 0.221 → exchange reports 0.331 → DB now 0.331; merge adds 0.110 →
    // DB ends at 0.441; next ACCOUNT_UPDATE / position-sync corrects
    // back to 0.331, but the debounced SL/TP update fires in between
    // and places a SL sized for the bogus 0.441 — concretely observed
    // 2026-05-14 04:26 BTCUSDT, algoId 4000001309952396 q=0.441 vs
    // exchange position 0.331). Trust Binance.
    let onTheExchange: PositionSize | null = null;
    let pyramidLiquidationPrice: string | undefined;
    const pyramidConn = this.connections.get(walletId);
    if (pyramidConn) {
      try {
        const pos = await withinReadLimit(getPosition(pyramidConn.apiClient, symbol));
        if (pos) {
          const lp = parseFloat(pos.liquidationPrice);
          if (Number.isFinite(lp)) pyramidLiquidationPrice = lp.toString();
          const quantity = Math.abs(parseFloat(pos.positionAmt || '0'));
          const entryPrice = parseFloat(pos.entryPrice || '0');
          if (quantity > 0 && entryPrice > 0) onTheExchange = { quantity, entryPrice };
        }
      } catch (error) {
        logger.warn({ executionId: freshExec.id, symbol, error: serializeError(error) }, '[FuturesUserStream] Position not read during a merge');
      }
    }

    const merged = await db.transaction(async (transaction) => {
      const [current] = await transaction.select().from(tradeExecutions).where(eq(tradeExecutions.id, freshExec.id)).for('update');
      if (current?.status !== 'open') return null;

      if (deleteExecId) {
        const deleted = await transaction
          .delete(tradeExecutions)
          .where(and(eq(tradeExecutions.id, deleteExecId), eq(tradeExecutions.status, 'pending')))
          .returning({ id: tradeExecutions.id });
        if (deleted.length === 0) return null;
      }

      const otherEntries = await transaction.select({ id: tradeExecutions.id }).from(tradeExecutions).where(
        and(
          eq(tradeExecutions.walletId, walletId),
          eq(tradeExecutions.symbol, symbol),
          eq(tradeExecutions.side, current.side),
          eq(tradeExecutions.status, 'open'),
          eq(tradeExecutions.marketType, 'FUTURES'),
          ne(tradeExecutions.id, current.id),
        )
      );
      const storedQuantity = parseFloat(current.quantity);
      const size = mergeSizes({
        stored: { quantity: storedQuantity, entryPrice: parseFloat(current.entryPrice) },
        added: { quantity: addedQty, entryPrice: addedPrice },
        onTheExchange,
        isTheOnlyEntry: otherEntries.length === 0,
        trackedFill,
        mayBeCountedAlready,
      });
      const [stored] = await transaction.update(tradeExecutions).set({
        entryPrice: size.entryPrice.toString(),
        quantity: size.quantity.toString(),
        ...(pyramidLiquidationPrice === undefined ? {} : { liquidationPrice: pyramidLiquidationPrice }),
        updatedAt: new Date(),
      }).where(eq(tradeExecutions.id, current.id)).returning();
      return stored ? { ...size, storedQuantity, stored } : null;
    });
    if (!merged) {
      logger.warn({ executionId: freshExec.id, symbol, deleteExecId }, '[FuturesUserStream] Entry no longer pending or position no longer open - not merged');
      return false;
    }

    const { quantity: newQty, entryPrice: newAvgPrice, isConfirmed, storedQuantity, stored } = merged;
    if (!isConfirmed) {
      confirmSizeLater({
        ctx: this,
        walletId,
        symbol,
        executionId: freshExec.id,
        storedQuantity,
        addedQuantity: addedQty,
        addedPrice,
        announcedQuantity,
        trackedFill,
      });
    }

    const hasProtection = stored.stopLoss ?? stored.takeProfit;
    if (hasProtection && isConfirmed) this.scheduleDebouncedSlTpUpdate(freshExec.id, walletId, symbol, { sizeIncreased: true });

    broadcastStoredExecution(stored);
    const wsService = getWebSocketService();
    if (wsService) {
      if (deleteExecId) {
        wsService.emitPositionUpdate(walletId, { id: deleteExecId, status: 'merged' });
      }

      // v1.6 Track F.4 — pyramid toast. User just added to an existing
      // position; explicit feedback so they don't mistake it for a
      // separate fill.
      if (announcedQuantity > 0 && isConfirmed) {
        emitPositionPyramidedToast(wsService, walletId, {
          executionId: freshExec.id,
          symbol,
          side: freshExec.side,
          addedQuantity: announcedQuantity,
          addedPrice,
          newAvgEntryPrice: newAvgPrice,
          newQuantity: newQty,
        });
      }
    }

    logger.info({ executionId: freshExec.id, symbol, newAvgPrice, newQty, deleteExecId, isConfirmed }, `[FuturesUserStream] ${logContext ?? 'Pyramided into existing position'} + emitted WS`);
    return true;
  }

  async syncPositionFromExchange(walletId: string, symbol: string, executionId: string, logContext: string, options: PositionSyncOptions = {}): Promise<boolean> {
    const connection = this.connections.get(walletId);
    if (!connection) return false;

    try {
      const exchangePos = await withinReadLimit(getPosition(connection.apiClient, symbol));
      if (!exchangePos) return false;

      const exchangeQty = Math.abs(parseFloat(exchangePos.positionAmt));
      const exchangePrice = parseFloat(exchangePos.entryPrice);
      if (exchangeQty === 0) return false;

      const [freshExec] = await db.select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId)).limit(1);
      if (freshExec?.status !== 'open') return false;

      const currentQty = parseFloat(freshExec.quantity);
      const currentPrice = parseFloat(freshExec.entryPrice);

      const otherOpenExecs = await db.select().from(tradeExecutions).where(
        and(
          eq(tradeExecutions.walletId, walletId),
          eq(tradeExecutions.symbol, symbol),
          eq(tradeExecutions.status, 'open'),
        )
      );

      if (otherOpenExecs.length > 1) {
        logger.info({ executionId, symbol, openCount: otherOpenExecs.length }, `[FuturesUserStream] ${logContext} — multiple open executions, skipping exchange sync to avoid qty overwrite`);
        return false;
      }

      const quantityChanged = Math.abs(currentQty - exchangeQty) >= 1e-6;
      if (!quantityChanged && Math.abs(currentPrice - exchangePrice) < 1e-8) {
        logger.trace({ executionId, symbol }, `[FuturesUserStream] ${logContext} — already in sync`);
        return false;
      }

      const lp = parseFloat(exchangePos.liquidationPrice);

      const [stored] = await db.update(tradeExecutions).set({
        quantity: exchangeQty.toString(),
        entryPrice: exchangePrice.toString(),
        ...(Number.isFinite(lp) ? { liquidationPrice: lp.toString() } : {}),
        updatedAt: new Date(),
      }).where(eq(tradeExecutions.id, executionId)).returning();
      if (stored) broadcastStoredExecution(stored);

      const resizesProtection = RESIZES_PROTECTION[options.protectionResize ?? 'ON_ANY_CHANGE'](quantityChanged);
      if ((freshExec.stopLoss || freshExec.takeProfit) && resizesProtection) this.scheduleDebouncedSlTpUpdate(executionId, walletId, symbol, { sizeIncreased: exchangeQty > currentQty });

      logger.info({ executionId, symbol, oldQty: currentQty, newQty: exchangeQty, oldPrice: currentPrice, newPrice: exchangePrice }, `[FuturesUserStream] ${logContext}`);
      return true;
    } catch (e) {
      logger.warn({ symbol, executionId, error: serializeError(e) }, `[FuturesUserStream] ${logContext} — exchange sync failed`);
      return false;
    }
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
    }, 60000);

    this.startHealthWatchdog();
  }

  stop(): void {
    this.isRunning = false;

    if (this.walletSubscriptionInterval) {
      clearInterval(this.walletSubscriptionInterval);
      this.walletSubscriptionInterval = null;
    }

    this.stopHealthWatchdog();

    for (const [walletId, connection] of this.connections) {
      this.releaseClient(connection.wsClient);
      this.connections.delete(walletId);
    }
    this.walletHealth.clear();

    this.shutdown();
    logger.info('[FuturesUserStream] Service stopped');
  }

  private startHealthWatchdog(): void {
    if (this.healthCheckInterval) return;
    this.healthCheckInterval = setInterval(
      () => { this.checkUserStreamHealth(); },
      BinanceFuturesUserStreamService.HEALTH_CHECK_INTERVAL_MS,
    );
  }

  private stopHealthWatchdog(): void {
    if (this.healthCheckInterval) {
      clearInterval(this.healthCheckInterval);
      this.healthCheckInterval = null;
    }
  }

  private checkUserStreamHealth(): void {
    const now = Date.now();
    for (const [walletId, health] of this.walletHealth) {
      const silenceMs = now - health.lastMessageAt;

      if (silenceMs > BinanceFuturesUserStreamService.STALE_THRESHOLD_MS && health.healthStatus === 'healthy') {
        health.healthStatus = 'degraded';
        logger.warn(
          { walletId, silenceMs, lastMessageAt: new Date(health.lastMessageAt).toISOString() },
          '[FuturesUserStream] User stream silent — marking degraded (UI only; SDK heartbeat owns reconnect)',
        );
      } else if (silenceMs <= BinanceFuturesUserStreamService.STALE_THRESHOLD_MS && health.healthStatus === 'degraded') {
        health.healthStatus = 'healthy';
        logger.info({ walletId }, '[FuturesUserStream] User stream recovered');
      }
    }
  }

  private endStreamSilence(walletId: string): void {
    const health = this.walletHealth.get(walletId);
    if (!health) return;
    health.lastMessageAt = Date.now();
    health.healthStatus = 'healthy';
  }

  private endConnectionLoss(walletId: string): StreamReconnectedPayload['down'] {
    const health = this.walletHealth.get(walletId);
    const from = health?.connectionLostAt ?? null;
    if (!health || from === null) return undefined;
    health.connectionLostAt = null;
    return { from, to: Date.now() };
  }

  private markListenKeyExpired(walletId: string): void {
    const health = this.walletHealth.get(walletId);
    if (health) health.listenKeyExpired = true;
  }

  private takeReconnectReason(walletId: string): 'listenkey_expired' | 'reconnected' {
    const health = this.walletHealth.get(walletId);
    if (!health?.listenKeyExpired) return 'reconnected';
    health.listenKeyExpired = false;
    return 'listenkey_expired';
  }

  private recordUserStreamActivity(walletId: string): void {
    const existing = this.walletHealth.get(walletId);
    if (!existing) return;
    const wasDegraded = existing.healthStatus === 'degraded';
    const silenceMs = Date.now() - existing.lastMessageAt;
    existing.lastMessageAt = Date.now();
    if (wasDegraded) {
      existing.healthStatus = 'healthy';
      logger.info({ walletId, silenceMs }, '[FuturesUserStream] User stream recovered on message receipt');
      // v1.6 Track F.2 — signal renderer to force-refresh trading
      // queries. Without this, after a stream gap the chart can stay
      // stale until the next BACKUP_POLLING_INTERVAL tick (5s) —
      // which is fine, but a deliberate refresh on reconnect cuts the
      // worst case to "as fast as the server can answer".
      const wsService = getWebSocketService();
      wsService?.emitStreamReconnected(walletId, {
        source: 'user',
        reason: 'recovered_message',
      });
    }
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
        this.endStreamSilence(wallet.id);
        logger.warn({ walletId: wallet.id, wsKey: (ctx as { wsKey?: string } | undefined)?.wsKey }, '[FuturesUserStream] Socket open');
      }));

      wsClient.on('reconnecting', whileInUse(() => {
        const health = this.walletHealth.get(wallet.id);
        if (health) {
          health.healthStatus = 'degraded';
          health.lastReconnectAt = Date.now();
          health.connectionLostAt ??= Date.now();
        }
        logger.warn({ walletId: wallet.id }, '[FuturesUserStream] SDK reconnecting');
      }));

      wsClient.on('close', whileInUse((ctx) => {
        logger.warn({ walletId: wallet.id, wsKey: (ctx as { wsKey?: string } | undefined)?.wsKey }, '[FuturesUserStream] Socket close');
      }));

      wsClient.on('response', whileInUse((response) => {
        logger.warn({ walletId: wallet.id, response: JSON.stringify(response).slice(0, 500) }, '[FuturesUserStream] SDK response');
      }));

      wsClient.on('reconnected', whileInUse(() => {
        const reason = this.takeReconnectReason(wallet.id);
        this.endStreamSilence(wallet.id);
        const down = this.endConnectionLoss(wallet.id);
        logger.info({ walletId: wallet.id }, '[FuturesUserStream] Reconnected - triggering full sync');

        void (async () => {
          try {
            this.invalidateWalletCache(wallet.id);
            const currentWallet = await this.getCachedWallet(wallet.id);
            if (currentWallet) {
              const syncResult = await positionSyncService.syncWallet(currentWallet);
              logger.info(
                {
                  walletId: wallet.id,
                  orphanedPositions: syncResult.changes.orphanedPositions.length,
                  unknownPositions: syncResult.changes.unknownPositions.length,
                  updatedPositions: syncResult.changes.updatedPositions.length,
                  balanceUpdated: syncResult.changes.balanceUpdated,
                },
                '[FuturesUserStream] Post-reconnect sync completed'
              );

              // Order-table reconciliation. Same as forceReconnectWallet —
              // see that path for full rationale. Without this, fills /
              // cancellations that arrived during the disconnect leave
              // orders rows stuck at NEW until the next 30s periodic
              // sweep, and the chart's pending lines stay visible.
              try {
                const { orderSyncService } = await import('../order-sync/order-sync');
                const orderResult = await orderSyncService.syncWallet(currentWallet);
                if (orderResult.synced) {
                  logger.info(
                    { walletId: wallet.id, orphanOrders: orderResult.orphanOrders.length, fixedOrders: orderResult.fixedOrders.length },
                    '[FuturesUserStream] Post-reconnect order sync completed',
                  );
                }
              } catch (orderSyncError) {
                logger.error(
                  { walletId: wallet.id, error: serializeError(orderSyncError) },
                  '[FuturesUserStream] Post-reconnect order sync failed',
                );
              }

              // Same income-event recovery as forceReconnectWallet —
              // funding / commission / realized-pnl events flow on a
              // separate Binance channel and may have been missed
              // during the disconnect.
              try {
                const { syncWalletIncome } = await import('../income-events/syncFromBinance');
                const incomeResult = await syncWalletIncome(currentWallet);
                if (incomeResult.inserted > 0 || incomeResult.linked > 0) {
                  logger.info(
                    {
                      walletId: wallet.id,
                      fetched: incomeResult.fetched,
                      inserted: incomeResult.inserted,
                      linked: incomeResult.linked,
                    },
                    '[FuturesUserStream] Post-reconnect income recovery completed',
                  );
                }
              } catch (incomeError) {
                logger.error(
                  { walletId: wallet.id, error: serializeError(incomeError) },
                  '[FuturesUserStream] Post-reconnect income recovery failed',
                );
              }
            }
          } catch (syncError) {
            logger.error(
              {
                walletId: wallet.id,
                error: serializeError(syncError),
              },
              '[FuturesUserStream] Post-reconnect sync failed'
            );
          }

          getWebSocketService()?.emitStreamReconnected(wallet.id, {
            source: 'user',
            reason,
            ...(down ? { down } : {}),
          });
        })();
      }));

      // User-data must go through the private subdomain — Binance split
      // the USDM URL on 2026-03-06 (legacy `usdm` deprecated 2026-04-23).
      // The SDK ≥3.5.6 coerces `usdm` → `usdmPrivate` defensively, but we
      // pick the explicit private key to be safe + clear at the call site.
      const wsKey: WsKey = walletType === 'testnet' ? 'usdmTestnetPrivate' : 'usdmPrivate';
      if (!(await this.openUserDataStream(wsClient, wsKey, bound.passed))) {
        logger.error(
          { walletId: wallet.id, walletType },
          '[FuturesUserStream] User data stream did not come up — wallet left unsubscribed for the next subscription sweep'
        );
        return;
      }

      this.connections.set(wallet.id, { wsClient, apiClient });
      this.walletHealth.set(wallet.id, {
        lastMessageAt: Date.now(),
        lastReconnectAt: 0,
        healthStatus: 'healthy',
        listenKeyExpired: false,
        connectionLostAt: null,
      });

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
      this.recordUserStreamActivity(walletId);
      if (typeof data !== 'object' || data === null) {
        return;
      }

      const message = data as Record<string, unknown>;
      const eventType = message['e'] as string;

      // One-shot warn-level confirmation that the WS stream is actually
      // delivering — without this, a silently-broken subscribe just shows
      // up as a quiet stream and "events never arrived" is the only signal.
      if (!this.firstMessageLoggedFor.has(walletId)) {
        this.firstMessageLoggedFor.add(walletId);
        logger.warn({ walletId, eventType }, '[FuturesUserStream] First WS event received');
      }

      // Persist every WS event before dispatch so we can reconstruct
      // exactly what arrived from Binance during any reported incident.
      // Cheap (one JSON line per event); rotates daily by UTC date.
      logBinanceEvent(walletId, 'usdm', message);

      switch (eventType) {
        case 'ORDER_TRADE_UPDATE':
          void handleOrderUpdateFn(this, walletId, message as unknown as FuturesOrderUpdate);
          break;
        case 'ACCOUNT_UPDATE':
          void handleAccountUpdateFn(this, walletId, message as unknown as FuturesAccountUpdate);
          break;
        case 'MARGIN_CALL':
          void handleMarginCallFn(this, walletId, message as unknown as FuturesMarginCall);
          break;
        case 'ACCOUNT_CONFIG_UPDATE':
          handleConfigUpdateFn(this, walletId, message as unknown as FuturesAccountConfigUpdate);
          break;
        case 'ALGO_UPDATE':
          void handleAlgoOrderUpdateFn(this, walletId, message as unknown as FuturesAlgoOrderUpdate);
          break;
        case 'CONDITIONAL_ORDER_TRIGGER_REJECT':
          void handleConditionalOrderRejectFn(this, walletId, message as unknown as FuturesConditionalOrderReject);
          break;
        case 'listenKeyExpired':
          logger.warn({ walletId }, '[FuturesUserStream] Listen key expired - the SDK reconnects with a fresh one');
          this.markListenKeyExpired(walletId);
          break;
        case 'TRADE_LITE':
        case 'STRATEGY_UPDATE':
        case 'GRID_UPDATE':
          logger.trace({ walletId, eventType }, '[FuturesUserStream] Known non-essential event — ignored');
          break;
        default:
          logger.warn({ walletId, eventType }, '[FuturesUserStream] Unhandled event type');
      }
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

  getHealthSnapshot(): { walletId: string; healthStatus: 'healthy' | 'degraded'; silenceMs: number; lastReconnectAt: number }[] {
    const now = Date.now();
    return Array.from(this.walletHealth.entries()).map(([walletId, state]) => ({
      walletId,
      healthStatus: state.healthStatus,
      silenceMs: now - state.lastMessageAt,
      lastReconnectAt: state.lastReconnectAt,
    }));
  }
}

export const binanceFuturesUserStreamService = new BinanceFuturesUserStreamService();
