import type { PositionSide, ProtectionMode } from '@marketmind/types';
import type { DatabaseType } from '../../../db/client';
import type { Wallet } from '../../../db/schema';
import { logger } from '../../../logging/logger';
import { getMinNotionalFilterService } from '../../../services/auto-trading/min-notional-filter';
import type { HeldSide } from '../../../services/executions/open-executions';
import { keepEntryInDoubt } from '../../../services/trading/entry-in-doubt';
import { MIN_NOTIONAL_OF_AN_UNLISTED_SYMBOL } from '../../../services/trading/order-quantity';
import { orderStepsOf, type OrderSteps } from '../../../services/trading/order-steps';
import { formatPriceForBinance } from '../../../utils/formatters';
import { isPositive } from '../../../utils/is-positive';
import { badRequest } from '../../../utils/trpc-errors';
import type { OrderWithQuantity } from './create-order-input';

const UNREAD_LEVERAGE = 1;

export interface OrderRequest {
  db: DatabaseType;
  userId: string;
  wallet: Wallet;
  turn: number;
  order: OrderWithQuantity;
}

export interface TicketLevels {
  stopLoss?: string;
  takeProfit?: string;
}

export interface LiveOrder extends OrderRequest {
  leverage: number;
  steps: OrderSteps;
  minNotional: number;
  sentLevels: TicketLevels;
  attachedLevels: TicketLevels;
  requestedProtection?: ProtectionMode;
}

interface FuturesOrderSetup {
  leverage: number;
  markPrice: number | null;
}

const ORDER_WITHOUT_FUTURES_SETUP: FuturesOrderSetup = { leverage: UNREAD_LEVERAGE, markPrice: null };

const readFuturesSetup = async ({ wallet, symbol, needsMarkPrice }: { wallet: Wallet; symbol: string; needsMarkPrice: boolean }): Promise<FuturesOrderSetup> => {
  const { createBinanceFuturesClient, getConfiguredLeverage, setMarginType } = await import('../../../services/binance/binance-futures-client');
  const client = createBinanceFuturesClient(wallet);
  const [, leverage, markPrice] = await Promise.allSettled([
    setMarginType(client, symbol, 'CROSSED').catch(() => {
      logger.warn({ symbol }, 'Could not apply margin type — proceeding with current settings');
    }),
    getConfiguredLeverage(client, symbol).catch(() => {
      logger.warn({ symbol }, 'Could not read leverage from exchange');
      return UNREAD_LEVERAGE;
    }),
    needsMarkPrice ? client.getMarkPrice({ symbol }).then((ticker) => parseFloat(String(ticker.markPrice))) : null,
  ]);
  if (markPrice.status === 'rejected') throw markPrice.reason;
  return { leverage: leverage.status === 'fulfilled' ? leverage.value : UNREAD_LEVERAGE, markPrice: markPrice.value };
};

const stopInsteadOfCrossingTheSpread = (order: OrderWithQuantity, markPrice: number | null): OrderWithQuantity => {
  if (markPrice === null || !isPositive(markPrice) || !order.price) return order;

  const { symbol, side, price } = order;
  const orderPrice = parseFloat(price);
  const wouldCrossSpread = side === 'SELL' ? orderPrice < markPrice : orderPrice > markPrice;
  if (!wouldCrossSpread) return order;

  logger.info({ symbol, side, orderPrice, markPrice }, 'Auto-correcting LIMIT to STOP_MARKET — order would cross spread');
  return { ...order, type: 'STOP_MARKET', stopPrice: price, price: undefined };
};

const formattedPrice = (price: string | undefined, tickSize: string | undefined): string | undefined =>
  price ? formatPriceForBinance(parseFloat(price), tickSize) : undefined;

export const priceAsSent = ({ steps }: LiveOrder, price: string | undefined): string | undefined =>
  formattedPrice(price, steps.tickSize);

export const prepareLiveOrder = async (request: OrderRequest): Promise<LiveOrder> => {
  const { wallet, order } = request;
  const { symbol, marketType, protectionMode } = order;
  const hasProtection = order.stopLoss !== undefined || order.takeProfit !== undefined;
  if (hasProtection && marketType === 'SPOT') {
    throw badRequest('Stop loss and take profit from the ticket are not available on live spot wallets yet');
  }

  const symbolFilters = await getMinNotionalFilterService().getSymbolFilters(marketType);
  const filters = symbolFilters.get(symbol);
  const steps = orderStepsOf(filters);
  const sentLevels: TicketLevels = {
    stopLoss: formattedPrice(order.stopLoss, steps.tickSize),
    takeProfit: formattedPrice(order.takeProfit, steps.tickSize),
  };
  const { leverage, markPrice } = marketType === 'FUTURES'
    ? await readFuturesSetup({ wallet, symbol, needsMarkPrice: order.type === 'LIMIT' && !!order.price })
    : ORDER_WITHOUT_FUTURES_SETUP;

  return {
    ...request,
    order: stopInsteadOfCrossingTheSpread(order, markPrice),
    leverage,
    steps,
    minNotional: filters?.minNotional ?? MIN_NOTIONAL_OF_AN_UNLISTED_SYMBOL,
    sentLevels,
    attachedLevels: protectionMode === 'OCO' ? sentLevels : {},
    requestedProtection: hasProtection ? protectionMode : undefined,
  };
};

export const refuseBelowMinNotional = ({ order, minNotional }: LiveOrder, price: number): void => {
  const notional = parseFloat(order.quantity) * price;
  if (notional < minNotional) {
    throw badRequest(
      `Order notional ($${notional.toFixed(2)}) is below the minimum of $${minNotional} for ${order.symbol}. Increase your position size % or deposit more funds.`,
    );
  }
};

export const keepWhenInDoubt = (live: LiveOrder) => async (error: unknown): Promise<never> => {
  const { wallet, order, sentLevels, requestedProtection } = live;
  if (order.marketType === 'FUTURES' && !order.reduceOnly) {
    await keepEntryInDoubt(error, {
      ...order,
      wallet,
      price: priceAsSent(live, order.stopPrice ?? order.price),
      stopLoss: sentLevels.stopLoss,
      takeProfit: sentLevels.takeProfit,
      protectionMode: requestedProtection,
    });
  }
  throw error;
};

export const heldSideOf = ({ walletId, symbol, marketType }: OrderWithQuantity, side: PositionSide): HeldSide =>
  ({ walletId, symbol, side, marketType });
