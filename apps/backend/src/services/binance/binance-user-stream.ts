import { eq } from 'drizzle-orm';
import { db } from '../../db';
import { wallets, type Wallet } from '../../db/schema';
import { isPaperWallet } from './binance-client';
import { logBinanceEvent } from './binance-event-logger';
import { logger, serializeError } from '../../logging/logger';
import { isLiveBinanceSpotWallet } from '../wallets/wallet-snapshot';
import { getWebSocketService } from '../websocket';
import { TIME_MS } from '../../constants';
import {
  dispatchUserDataEvent,
  type EventHandlerMap,
  type SpotExecutionReport,
  type SpotOutboundAccountPosition,
  type SpotBalanceUpdate,
} from '../user-stream';
import {
  handleOutboundAccountPosition,
  handleSpotBalanceUpdate,
} from '../user-stream/handle-spot-balance';
import { settleSpotOrder } from '../spot/spot-order-turn';
import { refreshSpotWalletBalance } from '../spot/spot-wallet-balance';
import { syncSpotOrders } from '../spot/sync-spot-orders';
import { describeChannelRefusal, openSpotAccountChannel, type SpotAccountChannel } from '../spot/spot-account-channel';

const ORDER_ACCEPTED = 'NEW';
const SUBSCRIPTION_SWEEP_MS = TIME_MS.MINUTE;

export class BinanceUserStreamService {
  private readonly channels = new Map<string, SpotAccountChannel>();
  private readonly walletsBeingSubscribed = new Set<string>();
  private readonly walletsBeingChecked = new Set<string>();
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
      await Promise.all(spotWallets.filter(isLiveBinanceSpotWallet).map(async (wallet) => {
        await this.subscribeWallet(wallet);
        await this.checkOrders(wallet);
      }));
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
      if (!(await this.readStoredWallet(walletId))) {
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

  private async checkOrders(wallet: Wallet): Promise<void> {
    if (this.walletsBeingChecked.has(wallet.id)) return;
    this.walletsBeingChecked.add(wallet.id);
    try {
      await syncSpotOrders(wallet);
      await refreshSpotWalletBalance(wallet);
    } catch (error) {
      logger.error({ walletId: wallet.id, error: serializeError(error) }, '[SpotUserStream] Orders not checked, the next sweep tries again');
    } finally {
      this.walletsBeingChecked.delete(wallet.id);
    }
  }

  private async readStoredWallet(walletId: string): Promise<Wallet | null> {
    const [stored] = await db.select().from(wallets).where(eq(wallets.id, walletId)).limit(1);
    return stored ?? null;
  }

  private async subscribeAgain(walletId: string): Promise<void> {
    const channel = this.channels.get(walletId);
    if (!channel) return;
    try {
      await channel.subscribe();
      logger.info({ walletId }, '[SpotUserStream] Subscribed again');
      const wallet = await this.readStoredWallet(walletId);
      if (wallet) await this.checkOrders(wallet);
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

  private async handleOrderUpdate(walletId: string, { x: change, X: status, s: symbol, i }: SpotExecutionReport): Promise<void> {
    if (change === ORDER_ACCEPTED) return;
    const orderId = String(i);
    try {
      const wallet = await this.readStoredWallet(walletId);
      if (!wallet) return;
      logger.info({ walletId, symbol, orderId, change, status }, '[SpotUserStream] Order changed');
      await settleSpotOrder({ wallet, symbol, orderId });
    } catch (error) {
      logger.error({ walletId, symbol, orderId, error: serializeError(error) }, '[SpotUserStream] The order could not be settled, the next check tries again');
    }
  }
}

export const binanceUserStreamService = new BinanceUserStreamService();
