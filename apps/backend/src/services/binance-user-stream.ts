
import { and, eq, sql } from 'drizzle-orm';
import { db } from '../db';
import { tradeExecutions, wallets, type Wallet } from '../db/schema';
import { createBinanceClient, isPaperWallet } from './binance-client';
import { guardBinanceCall } from './binance-api-cache';
import { logBinanceEvent } from './binance-event-logger';
import { logger, serializeError } from './logger';
import { isLiveBinanceSpotWallet } from './wallet-snapshot';
import { getWebSocketService } from './websocket';
import { binancePriceStreamService } from './binance-price-stream';
import { TIME_MS } from '../constants';
import {
  dispatchUserDataEvent,
  type EventHandlerMap,
  type SpotExecutionReport,
  type SpotOutboundAccountPosition,
  type SpotBalanceUpdate,
} from './user-stream';
import {
  handleOutboundAccountPosition,
  handleSpotBalanceUpdate,
} from './user-stream/handle-spot-balance';
import { describeChannelRefusal, openSpotAccountChannel, type SpotAccountChannel } from './spot/spot-account-channel';
import { openPendingSpotEntry } from './user-stream/open-spot-entry';

const SUBSCRIPTION_SWEEP_MS = TIME_MS.MINUTE;

export class BinanceUserStreamService {
  private readonly channels = new Map<string, SpotAccountChannel>();
  private readonly walletsBeingSubscribed = new Set<string>();
  private sweep: ReturnType<typeof setInterval> | null = null;

  async start(): Promise<void> {
    if (this.sweep) return;
    this.sweep = setInterval(() => {
      void this.subscribeAllWallets();
    }, SUBSCRIPTION_SWEEP_MS);
    await this.subscribeAllWallets();
  }

  stop(): void {
    if (this.sweep) clearInterval(this.sweep);
    this.sweep = null;
    for (const channel of this.channels.values()) channel.close();
    this.channels.clear();
    logger.info('[SpotUserStream] Service stopped');
  }

  isWalletSubscribed(walletId: string): boolean {
    return this.channels.has(walletId);
  }

  private async subscribeAllWallets(): Promise<void> {
    try {
      const spotWallets = await db.select().from(wallets).where(eq(wallets.marketType, 'SPOT'));
      await Promise.all(spotWallets.filter(isLiveBinanceSpotWallet).map((wallet) => this.subscribeWallet(wallet)));
    } catch (error) {
      logger.error({ error: serializeError(error) }, '[SpotUserStream] Could not read the wallets to subscribe');
    }
  }

  async subscribeWallet(wallet: Wallet): Promise<void> {
    const { id: walletId } = wallet;
    if (isPaperWallet(wallet) || this.channels.has(walletId) || this.walletsBeingSubscribed.has(walletId)) return;

    this.walletsBeingSubscribed.add(walletId);
    let channel: SpotAccountChannel | undefined;
    try {
      channel = openSpotAccountChannel(wallet, {
        onEvent: (event) => this.handleUserDataMessage(walletId, event),
        onReconnected: () => void this.subscribeAgain(walletId),
        onRefused: (refusal) => logger.warn({ walletId, ...refusal }, '[SpotUserStream] The exchange refused a request of the account channel'),
      });
      await channel.subscribe();
      if (!(await this.isWalletStored(walletId))) {
        channel.close();
        logger.warn({ walletId }, '[SpotUserStream] Wallet deleted while its channel was being subscribed');
        return;
      }
      this.channels.set(walletId, channel);
      logger.info({ walletId }, '[SpotUserStream] Subscribed');
    } catch (error) {
      channel?.close();
      logger.error({ walletId, ...describeChannelRefusal(error) }, '[SpotUserStream] Not subscribed, the next sweep tries again');
    } finally {
      this.walletsBeingSubscribed.delete(walletId);
    }
  }

  unsubscribeWallet(walletId: string): void {
    const channel = this.channels.get(walletId);
    if (!channel) return;
    channel.close();
    this.channels.delete(walletId);
    logger.info({ walletId }, '[SpotUserStream] Unsubscribed');
  }

  private async isWalletStored(walletId: string): Promise<boolean> {
    const [stored] = await db.select({ id: wallets.id }).from(wallets).where(eq(wallets.id, walletId)).limit(1);
    return stored !== undefined;
  }

  private async subscribeAgain(walletId: string): Promise<void> {
    const channel = this.channels.get(walletId);
    if (!channel) return;
    try {
      await channel.subscribe();
      logger.info({ walletId }, '[SpotUserStream] Subscribed again');
      getWebSocketService()?.emitStreamReconnected(walletId, { source: 'user', reason: 'reconnected' });
    } catch (error) {
      channel.close();
      if (this.channels.get(walletId) === channel) this.channels.delete(walletId);
      logger.error({ walletId, ...describeChannelRefusal(error) }, '[SpotUserStream] Not subscribed after a reconnection, the next sweep opens a new channel');
    }
  }

  private readonly handlers: EventHandlerMap = {
    executionReport: (walletId, event) =>
      this.handleOrderUpdate(walletId, event as SpotExecutionReport),
    outboundAccountPosition: (walletId, event) =>
      handleOutboundAccountPosition(walletId, event as SpotOutboundAccountPosition),
    balanceUpdate: (walletId, event) =>
      handleSpotBalanceUpdate(walletId, event as SpotBalanceUpdate),
    eventStreamTerminated: (walletId) => {
      logger.warn({ walletId }, '[SpotUserStream] The exchange ended the account events, subscribing again');
      return this.subscribeAgain(walletId);
    },
  };

  private handleUserDataMessage(walletId: string, data: unknown): void {
    try {
      // Persist every spot WS event before dispatch — same rationale
      // as the USDM stream. One JSON line per event in
      // `logs/binance-events/YYYY-MM-DD.log`.
      logBinanceEvent(walletId, 'spot', data);
      dispatchUserDataEvent(data, this.handlers, {
        walletId,
        logPrefix: '[SpotUserStream]',
      });
    } catch (error) {
      logger.error({
        walletId,
        error: serializeError(error),
      }, 'Error handling user data message');
    }
  }

  private async handleOrderUpdate(walletId: string, event: SpotExecutionReport): Promise<void> {
    try {
      const { s: symbol, X: status, x: execType, i: rawOrderId, L: lastFilledPrice, z: executedQty, o: orderType, n: commissionAmount, N: commissionAsset } = event;
      const orderId = String(rawOrderId);

      logger.info({
        walletId,
        symbol,
        orderId,
        status,
        execType,
        orderType,
      }, 'Order update received');

      if (execType === 'TRADE' && status === 'FILLED') {
        const [pendingExecution] = await db
          .select()
          .from(tradeExecutions)
          .where(
            and(
              eq(tradeExecutions.walletId, walletId),
              eq(tradeExecutions.symbol, symbol),
              eq(tradeExecutions.status, 'pending'),
            )
          )
          .limit(1);

        if (pendingExecution?.entryOrderId === orderId) {
          const fillPrice = parseFloat(lastFilledPrice);
          const entryFee = parseFloat(commissionAmount || '0');
          logger.info({
            executionId: pendingExecution.id,
            symbol,
            orderId,
            fillPrice,
            entryFee,
            commissionAsset,
          }, '✓ Pending LIMIT order FILLED via WebSocket - activating position');

          await openPendingSpotEntry({
            walletId,
            orderId,
            price: fillPrice,
            fee: { amount: entryFee, asset: commissionAsset ?? 'USDT' },
          });

          return;
        }

        const [execution] = await db
          .select()
          .from(tradeExecutions)
          .where(
            and(
              eq(tradeExecutions.walletId, walletId),
              eq(tradeExecutions.symbol, symbol),
              eq(tradeExecutions.status, 'open'),
            )
          )
          .limit(1);

        if (!execution) {
          logger.warn({ walletId, symbol, orderId }, 'No open execution found for order');
          return;
        }

        const isSLOrder = execution.stopLossOrderId && execution.stopLossOrderId === orderId;
        const isTPOrder = execution.takeProfitOrderId && execution.takeProfitOrderId === orderId;

        if (!isSLOrder && !isTPOrder) {
          logger.warn({ walletId, symbol, orderId, executionId: execution.id }, 'Order not recognized as SL or TP');
          return;
        }

        const [wallet] = await db
          .select()
          .from(wallets)
          .where(eq(wallets.id, walletId))
          .limit(1);

        if (!wallet) {
          throw new Error(`Wallet not found: ${walletId}`);
        }

        const client = createBinanceClient(wallet);
        const orderToCancel = isSLOrder ? execution.takeProfitOrderId : execution.stopLossOrderId;

        if (orderToCancel) {
          try {
            await guardBinanceCall(() => client.cancelOrder({ symbol, orderId: Number(orderToCancel) }));
            logger.info({
              executionId: execution.id,
              cancelledOrderId: orderToCancel,
              reason: isSLOrder ? 'SL filled, cancelling TP' : 'TP filled, cancelling SL',
            }, 'Opposite order cancelled');
          } catch (cancelError) {
            logger.error({
              error: serializeError(cancelError),
              orderToCancel,
            }, 'Failed to cancel opposite order');
          }
        }

        const exitPrice = parseFloat(lastFilledPrice);
        const quantity = parseFloat(executedQty);
        const entryPrice = parseFloat(execution.entryPrice);

        let grossPnl = 0;
        if (execution.side === 'LONG') {
          grossPnl = (exitPrice - entryPrice) * quantity;
        } else {
          grossPnl = (entryPrice - exitPrice) * quantity;
        }

        const actualExitFee = parseFloat(commissionAmount || '0');
        const actualEntryFee = parseFloat(execution.entryFee ?? '0');
        const totalFees = actualEntryFee + actualExitFee;
        const pnl = grossPnl - totalFees;

        const pnlPercent = (pnl / (entryPrice * quantity)) * 100;

        const closeResult = await db
          .update(tradeExecutions)
          .set({
            status: 'closed',
            exitPrice: exitPrice.toString(),
            closedAt: new Date(),
            pnl: pnl.toString(),
            pnlPercent: pnlPercent.toString(),
            fees: totalFees.toString(),
            entryFee: actualEntryFee.toString(),
            exitFee: actualExitFee.toString(),
            stopLossOrderId: null,
            takeProfitOrderId: null,
            stopLossAlgoId: null,
            takeProfitAlgoId: null,
            updatedAt: new Date(),
          })
          .where(and(eq(tradeExecutions.id, execution.id), eq(tradeExecutions.status, 'open')))
          .returning({ id: tradeExecutions.id });

        if (closeResult.length === 0) {
          logger.info({ executionId: execution.id, symbol }, 'Position already closed by another process - skipping');
          return;
        }

        await db
          .update(wallets)
          .set({
            currentBalance: sql`CAST(${wallets.currentBalance} AS DECIMAL(20,8)) + ${pnl}`,
            updatedAt: new Date(),
          })
          .where(eq(wallets.id, walletId));

        logger.info({
          walletId,
          walletType: wallet.walletType,
          pnl,
        }, '> Wallet balance updated atomically via user stream');

        binancePriceStreamService.invalidateExecutionCache(symbol);

        const wsService = getWebSocketService();
        if (wsService) {
          wsService.emitPositionUpdate(walletId, {
            ...execution,
            status: 'closed',
            exitPrice: exitPrice.toString(),
            pnl: pnl.toString(),
            pnlPercent: pnlPercent.toString(),
          });
        }

        logger.info({
          executionId: execution.id,
          symbol,
          exitPrice,
          pnl: pnl.toFixed(2),
          pnlPercent: pnlPercent.toFixed(2),
        }, 'Position closed via Binance order fill');
      }
    } catch (error) {
      logger.error({
        walletId,
        error: serializeError(error),
      }, 'Error handling order update');
    }
  }
}

export const binanceUserStreamService = new BinanceUserStreamService();
