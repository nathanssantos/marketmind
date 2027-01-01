import { tradeExecutions, type TradeExecution } from '../../../db/schema';
import { findOpenExecutionId, isOpenOnSide } from '../../../services/executions/open-executions';
import type { OrderResult } from '../../../services/market-client-factory';
import { storeExchangeEntryFill } from '../../../services/trading/entry-fill';
import { listLegsUnmetByProtectionInPlace, placeEntryProtection } from '../../../services/trading/entry-protection';
import { linkProtectionOfNewEntry } from '../../../services/trading/link-entry-protection';
import { oppositeOf, toPositionSide } from '../../../services/trading/paper-fill';
import { applyTicketProtectionToPositionAdd } from '../../../services/trading/position-add-protection';
import { generateEntityId } from '../../../utils/id';
import { isPositive } from '../../../utils/is-positive';
import { heldSideOf, type LiveOrder } from './live-order';
import { storeEntry } from './store-entry';

type TradeOnTheSide = Pick<TradeExecution,
  'id' | 'stopLoss' | 'takeProfit' | 'stopLossAlgoId' | 'stopLossOrderId' | 'takeProfitAlgoId' | 'takeProfitOrderId'>;

interface FilledEntry {
  order: OrderResult;
  wasSideOpenBefore: boolean;
}

interface EntryToProtect {
  id: string;
  quantity: number;
  inPlace?: TradeOnTheSide;
}

const hasProtectionOrders = ({ stopLossAlgoId, stopLossOrderId, takeProfitAlgoId, takeProfitOrderId }: TradeOnTheSide): boolean =>
  Boolean(stopLossAlgoId ?? stopLossOrderId ?? takeProfitAlgoId ?? takeProfitOrderId);

const answeredAveragePriceOf = ({ avgPrice }: OrderResult): number => parseFloat(avgPrice ?? '0');

const fillPriceOf = ({ order }: LiveOrder, filled: OrderResult): number =>
  [
    answeredAveragePriceOf(filled),
    parseFloat(filled.price ?? '0'),
    parseFloat(order.price ?? '0'),
    order.referencePrice ?? 0,
  ].find((price) => Number.isFinite(price) && price > 0) ?? 0;

const readTradeOnTheSide = async ({ db, order }: LiveOrder): Promise<TradeOnTheSide | undefined> => {
  const [trade] = await db
    .select({
      id: tradeExecutions.id,
      stopLoss: tradeExecutions.stopLoss,
      takeProfit: tradeExecutions.takeProfit,
      stopLossAlgoId: tradeExecutions.stopLossAlgoId,
      stopLossOrderId: tradeExecutions.stopLossOrderId,
      takeProfitAlgoId: tradeExecutions.takeProfitAlgoId,
      takeProfitOrderId: tradeExecutions.takeProfitOrderId,
    })
    .from(tradeExecutions)
    .where(isOpenOnSide(heldSideOf(order, toPositionSide(order.side))))
    .limit(1);
  return trade;
};

const protectAddedQuantity = async (live: LiveOrder, positionId: string, addedQuantity: number): Promise<string[]> => {
  const { wallet, userId, order, sentLevels, requestedProtection } = live;
  if (!requestedProtection) return [];
  return applyTicketProtectionToPositionAdd({
    wallet,
    positionId,
    userId,
    symbol: order.symbol,
    side: toPositionSide(order.side),
    addedQuantity,
    ...sentLevels,
    protectionMode: requestedProtection,
  });
};

const protectOpenedEntry = async (live: LiveOrder, { id, quantity, inPlace }: EntryToProtect): Promise<string[]> => {
  const { wallet, userId, order, sentLevels, attachedLevels, requestedProtection } = live;
  if (!requestedProtection) return [];
  if (inPlace && hasProtectionOrders(inPlace)) return listLegsUnmetByProtectionInPlace(sentLevels, inPlace);

  const { symbol, marketType } = order;
  const protection = await placeEntryProtection({
    wallet,
    userId,
    symbol,
    side: toPositionSide(order.side),
    quantity,
    marketType,
    ...sentLevels,
    protectionMode: requestedProtection,
  });
  if (requestedProtection === 'OCO') {
    await linkProtectionOfNewEntry({ wallet, entry: { id, symbol, marketType }, ...attachedLevels, protection });
  }
  return protection.errors;
};

const storeFilledEntry = async (live: LiveOrder, filled: OrderResult, quantity: number): Promise<string | null> => {
  const price = fillPriceOf(live, filled);
  if (price <= 0) return null;

  const id = generateEntityId();
  await storeEntry(live, {
    id,
    entryPrice: String(price),
    quantity: String(quantity),
    entryOrderId: filled.orderId,
    entryOrderType: 'MARKET',
    status: 'open',
  });
  return id;
};

export const bookFilledEntry = async (live: LiveOrder, { order: filled, wasSideOpenBefore }: FilledEntry): Promise<string[]> => {
  const { db, wallet, order } = live;
  const oppositeId = await findOpenExecutionId(db, heldSideOf(order, oppositeOf(toPositionSide(order.side))));
  const quantity = parseFloat(filled.executedQty ?? filled.origQty ?? '0');
  if (oppositeId || !isPositive(quantity)) return [];

  const tradeOnTheSide = await readTradeOnTheSide(live);
  if (tradeOnTheSide && wasSideOpenBefore) return protectAddedQuantity(live, tradeOnTheSide.id, quantity);

  const executionId = tradeOnTheSide?.id ?? await storeFilledEntry(live, filled, quantity);
  if (!executionId) return [];

  const protectionErrors = await protectOpenedEntry(live, { id: executionId, quantity, inPlace: tradeOnTheSide });
  await storeExchangeEntryFill({
    wallet,
    symbol: order.symbol,
    orderId: filled.orderId,
    executionId,
    entryPriceSource: tradeOnTheSide || answeredAveragePriceOf(filled) > 0 ? 'EXCHANGE' : 'PLACEHOLDER',
  });
  return protectionErrors;
};
