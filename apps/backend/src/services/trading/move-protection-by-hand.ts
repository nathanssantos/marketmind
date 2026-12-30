import { and, eq } from 'drizzle-orm';
import type { MarketType } from '@marketmind/types';
import { db } from '../../db';
import { tradeExecutions, type TradeExecution, type Wallet } from '../../db/schema';
import { badRequest, conflict, notFound } from '../../utils/trpc-errors';
import { isPaperWallet } from '../binance-client';
import type { ProtectionOrderField } from '../execution-manager';
import { changeSpotProtection } from '../spot/spot-protection';
import { isLiveBinanceSpotWallet } from '../wallet-snapshot';
import { updateStopLossOrder, updateTakeProfitOrder } from '../protection-orders';
import { linkedOrderOf, placedLegOf } from '../user-stream/placed-protection-leg';
import { linkPlacedLegs, type PlacedLeg } from '../user-stream/protection-link-write';
import type { LinkedOrder } from '../user-stream/protection-orders-in-place';

const MAX_TRIES = 3;

export const TRADE_KEEPS_CHANGING = 'The trade changed while this was being saved. Check its stop and target and try again.';

export interface OwnExecution {
  executionId: string;
  userId: string;
}

export interface LegMovedByHand extends OwnExecution {
  wallet: Wallet;
  field: ProtectionOrderField;
  price: number;
}

export interface MovedLeg extends LinkedOrder {
  price: string;
}

export const readChangeableExecution = async ({ executionId, userId }: OwnExecution): Promise<TradeExecution> => {
  const [execution] = await db
    .select()
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.id, executionId), eq(tradeExecutions.userId, userId)))
    .limit(1);
  if (!execution) throw notFound('Trade execution');
  if (execution.status !== 'open' && execution.status !== 'pending') throw badRequest('Trade execution is not open or pending');
  return execution;
};

const placeAtThePrice = async ({ wallet, field, price }: LegMovedByHand, execution: TradeExecution): Promise<PlacedLeg> => {
  const linked = linkedOrderOf(execution, field);
  if (isPaperWallet(wallet)) return { field, replaced: linked, update: { [field]: price.toString() } };

  const replaceOrder = field === 'stopLoss' ? updateStopLossOrder : updateTakeProfitOrder;
  const result = await replaceOrder({
    wallet,
    symbol: execution.symbol,
    side: execution.side,
    quantity: parseFloat(execution.quantity),
    triggerPrice: price,
    marketType: execution.marketType as MarketType,
    currentAlgoId: linked.algoId,
    currentOrderId: linked.orderId,
    currentTriggerPrice: execution[field],
    executionId: execution.id,
  });
  return placedLegOf({ wallet, execution, field, result, update: { [field]: result.triggerPrice ?? price.toString() } });
};

const moveSpotLeg = async ({ wallet, executionId, field, price }: LegMovedByHand): Promise<MovedLeg> => {
  const changed = await changeSpotProtection({ wallet, executionId, levels: { [field]: price } });
  return { ...linkedOrderOf(changed, field), price: changed[field] ?? price.toString() };
};

export const moveLegByHand = async (move: LegMovedByHand): Promise<MovedLeg> => {
  if (isLiveBinanceSpotWallet(move.wallet)) return moveSpotLeg(move);

  for (let tried = 0; tried < MAX_TRIES; tried += 1) {
    const execution = await readChangeableExecution(move);
    const leg = await placeAtThePrice(move, execution);
    const { missed } = await linkPlacedLegs({ executionId: execution.id, symbol: execution.symbol, status: execution.status, legs: [leg] });
    if (missed.length > 0) continue;
    const { algoId, orderId } = leg.placed ?? leg.replaced;
    return { algoId, orderId, price: leg.update[move.field] ?? move.price.toString() };
  }
  throw conflict(TRADE_KEEPS_CHANGING);
};
