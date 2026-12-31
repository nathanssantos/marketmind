import type { Wallet } from '../../db/schema';
import { getFuturesClient } from '../../exchange';
import { formatPriceForBinance, formatQuantityForBinance } from '../../utils/formatters';
import { logger, serializeError } from '../../logging/logger';
import { getMinNotionalFilterService } from '../auto-trading/min-notional-filter';
import type { ProtectionOrderResult } from '../protection/protection-orders';

export interface LinkedOrder {
  algoId: string | null;
  orderId: string | null;
}

export type FindOrderInPlace = (linked: LinkedOrder, wantedPrice: string) => ProtectionOrderResult | null;

const NOTHING_IN_PLACE: FindOrderInPlace = () => null;

export const readProtectionOrdersInPlace = async (position: {
  wallet: Wallet;
  symbol: string;
  quantity: number;
  linkedOrders: LinkedOrder[];
}): Promise<FindOrderInPlace> => {
  const { wallet, symbol, quantity, linkedOrders } = position;
  if (linkedOrders.every(({ algoId }) => !algoId)) return NOTHING_IN_PLACE;

  try {
    const symbolFilters = await getMinNotionalFilterService().getSymbolFilters('FUTURES');
    const filters = symbolFilters.get(symbol);
    if (!filters) return NOTHING_IN_PLACE;

    const openOrders = await getFuturesClient(wallet).getOpenAlgoOrders(symbol);
    const quantityAsSent = parseFloat(formatQuantityForBinance(quantity, filters.stepSize?.toString()));

    return ({ algoId, orderId }, wantedPrice) => {
      if (!algoId || orderId) return null;
      const order = openOrders.find((openOrder) => openOrder.algoId === algoId);
      if (!order?.triggerPrice) return null;

      const priceAsSent = parseFloat(formatPriceForBinance(parseFloat(wantedPrice), filters.tickSize?.toString()));
      const isAsWanted = parseFloat(order.quantity) === quantityAsSent && parseFloat(order.triggerPrice) === priceAsSent;
      return isAsWanted ? { algoId, isAlgoOrder: true, triggerPrice: order.triggerPrice } : null;
    };
  } catch (error) {
    logger.warn({ symbol, error: serializeError(error) }, '[FuturesUserStream] Could not read the protection orders in place, replacing them');
    return NOTHING_IN_PLACE;
  }
};
