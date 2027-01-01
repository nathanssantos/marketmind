import type { Wallet } from '../../../db/schema';
import { logger } from '../../../logging/logger';
import { filledOr } from '../../../services/binance/filled-or';
import { quantityHeldAt } from '../../../services/spot/place-spot-order';
import { calculateQtyFromPercent } from '../../../services/trading/order-quantity';
import { isLiveBinanceSpotWallet } from '../../../services/wallets/wallet-snapshot';
import { isPositive } from '../../../utils/is-positive';
import { badRequest } from '../../../utils/trpc-errors';
import type { OrderWithQuantity, RequestedOrder } from './create-order-input';

const referencePriceOf = ({ referencePrice, price, stopPrice }: RequestedOrder): number =>
  referencePrice ?? parseFloat(filledOr(price, filledOr(stopPrice, '0')));

const quantityFromPercent = async (wallet: Wallet, request: RequestedOrder, percent: number): Promise<string> => {
  const { symbol, side, marketType } = request;
  if (isLiveBinanceSpotWallet(wallet) && side === 'SELL') return quantityHeldAt(wallet, symbol, percent);

  const price = referencePriceOf(request);
  if (!isPositive(price)) throw badRequest('referencePrice (or price/stopPrice) is required when percent is provided');

  const { quantity, leverage, balance, notional } = await calculateQtyFromPercent({ wallet, symbol, marketType, percent, price });
  logger.info({ walletId: wallet.id, symbol, percent, leverage, balance, notional, quantity }, 'Computed quantity from percent (server-side)');
  return quantity;
};

export const withResolvedQuantity = async (wallet: Wallet, request: RequestedOrder): Promise<OrderWithQuantity> => {
  const quantity = request.percent === undefined ? request.quantity : await quantityFromPercent(wallet, request, request.percent);
  if (!quantity) throw badRequest('Quantity resolution failed');
  return { ...request, quantity };
};
