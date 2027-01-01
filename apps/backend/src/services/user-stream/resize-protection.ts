import { sleep } from '@marketmind/utils';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type TradeExecution, type Wallet } from '../../db/schema';
import { getFuturesClient } from '../../exchange';
import { logger, serializeError } from '../../logging/logger';
import { isOrderNotFound } from '../binance/binance-errors';
import type { ProtectionOrderField } from '../executions/execution-manager';
import { updateStopLossOrder, updateTakeProfitOrder, type ProtectionOrderResult } from '../protection/protection-orders';
import type { ProtectionLeg } from '../trading/entry-protection';
import type { LegNotResized } from './emit-position-toast';
import { linkedOrderOf, placedLegOf } from './placed-protection-leg';
import { finishPendingLinkWrite, linkPlacedLegs, type PlacedLeg } from './protection-link-write';
import { readProtectionOrdersInPlace, type FindOrderInPlace, type LinkedOrder } from './protection-orders-in-place';
import type { UserStreamContext } from './types';

export interface ProtectionLegPrices {
  stopLoss?: string;
  takeProfit?: string;
  stopLossBefore?: string | null;
  takeProfitBefore?: string | null;
}

type ProtectionLegOutcome = 'PLACED' | 'REFUSED' | 'NOT_REQUESTED';

export interface ProtectionResizeOutcome {
  executionOpen: boolean;
  stopLoss: ProtectionLegOutcome;
  takeProfit: ProtectionLegOutcome;
  refusals: LegNotResized[];
  reasonNotRun?: string;
  legsMovedMeanwhile?: ProtectionLeg[];
}

export interface ProtectionResizeRequest {
  executionId: string;
  walletId: string;
  symbol: string;
  legPrices?: ProtectionLegPrices;
  legs?: readonly ProtectionLeg[];
}

interface LegPlan {
  leg: ProtectionLeg;
  field: ProtectionOrderField;
  newLevel: string | undefined;
  movedMeanwhile: boolean;
  price: string | null;
  linked: LinkedOrder;
}

interface PositionToProtect {
  wallet: Wallet;
  execution: TradeExecution;
  findOrderInPlace: FindOrderInPlace;
}

interface LegPlacement extends LegPlan {
  result: ProtectionOrderResult | null;
  refusalReason: string | null;
}

export const BOTH_LEGS: readonly ProtectionLeg[] = ['STOP_LOSS', 'TAKE_PROFIT'];
export const NOTHING_PLACED: ProtectionResizeOutcome = { executionOpen: true, stopLoss: 'NOT_REQUESTED', takeProfit: 'NOT_REQUESTED', refusals: [] };

const EXECUTION_NOT_OPEN: ProtectionResizeOutcome = { ...NOTHING_PLACED, executionOpen: false };
const WALLET_NOT_READ: ProtectionResizeOutcome = { ...NOTHING_PLACED, reasonNotRun: 'The wallet could not be read' };
const LEG_CHANGED_MEANWHILE = 'The stop or target changed while it was being resized';
const LEG_LABELS: Record<ProtectionLeg, string> = { STOP_LOSS: 'SL', TAKE_PROFIT: 'TP' };
const WAIT_BEFORE_THE_SECOND_TRY_MS = 100;

const planLeg = (leg: ProtectionLeg, execution: TradeExecution, { legPrices = {}, legs = BOTH_LEGS }: ProtectionResizeRequest): LegPlan => {
  const field = leg === 'STOP_LOSS' ? 'stopLoss' : 'takeProfit';
  const levelBefore = leg === 'STOP_LOSS' ? legPrices.stopLossBefore : legPrices.takeProfitBefore;
  const level = execution[field];
  const requestedLevel = legPrices[field];
  const newLevel = levelBefore === undefined || levelBefore === level ? requestedLevel : undefined;
  return {
    leg,
    field,
    newLevel,
    movedMeanwhile: newLevel !== requestedLevel,
    price: legs.includes(leg) ? newLevel ?? level : null,
    linked: linkedOrderOf(execution, field),
  };
};

const updateLegOrder = ({ leg, field, linked }: LegPlan, price: string, { wallet, execution }: PositionToProtect): Promise<ProtectionOrderResult> => {
  const updateOrder = leg === 'STOP_LOSS' ? updateStopLossOrder : updateTakeProfitOrder;
  return updateOrder({
    wallet,
    symbol: execution.symbol,
    side: execution.side,
    quantity: parseFloat(execution.quantity),
    triggerPrice: parseFloat(price),
    marketType: 'FUTURES',
    currentAlgoId: linked.algoId,
    currentOrderId: linked.orderId,
    currentTriggerPrice: execution[field],
    executionId: execution.id,
  });
};

const placeLeg = async (plan: LegPlan, position: PositionToProtect): Promise<LegPlacement> => {
  const { leg, price, linked } = plan;
  if (!price) return { ...plan, result: null, refusalReason: null };

  const place = async (): Promise<LegPlacement> => ({
    ...plan,
    result: position.findOrderInPlace(linked, price) ?? await updateLegOrder(plan, price, position),
    refusalReason: null,
  });
  const refuse = (error: unknown, detail: string): LegPlacement => {
    const { symbol, id: executionId } = position.execution;
    logger.error({ error: serializeError(error), symbol, executionId }, `[FuturesUserStream] CRITICAL: Failed to place debounced ${LEG_LABELS[leg]} ${detail}`);
    return { ...plan, result: null, refusalReason: serializeError(error) };
  };

  try {
    return await place();
  } catch (error) {
    if (!isOrderNotFound(error)) return refuse(error, '— the order already in place, if any, was kept');
  }
  await sleep(WAIT_BEFORE_THE_SECOND_TRY_MS);
  try {
    return await place();
  } catch (error) {
    return refuse(error, 'after retry');
  }
};

const placedLegsOf = (placements: LegPlacement[], { wallet, execution }: PositionToProtect): PlacedLeg[] =>
  placements.flatMap(({ field, result, newLevel }) => {
    if (!result) return [];
    const update: Partial<TradeExecution> = newLevel === undefined ? {} : { [field]: result.triggerPrice ?? newLevel };
    return [placedLegOf({ wallet, execution, field, result, update })];
  });

const readCoveredQuantity = async (wallet: Wallet, symbol: string, { algoId, orderId }: LinkedOrder): Promise<string | null> => {
  if (!algoId) return orderId ? null : '0';
  try {
    const openOrders = await getFuturesClient(wallet).getOpenAlgoOrders(symbol);
    return openOrders.find((order) => order.algoId === algoId)?.quantity ?? '0';
  } catch (error) {
    logger.warn({ symbol, algoId, error: serializeError(error) }, '[FuturesUserStream] Could not read the size a protection order still covers');
    return null;
  }
};

const refusalsOf = async (placements: LegPlacement[], { wallet, execution: { symbol, quantity } }: PositionToProtect): Promise<LegNotResized[]> => {
  const refusals: LegNotResized[] = [];
  for (const { leg, refusalReason, linked } of placements) {
    if (refusalReason === null) continue;
    refusals.push({ symbol, leg, reason: refusalReason, quantity, covered: await readCoveredQuantity(wallet, symbol, linked) });
  }
  return refusals;
};

const outcomeOf = ({ price, result }: LegPlacement): ProtectionLegOutcome => {
  if (!price) return 'NOT_REQUESTED';
  return result ? 'PLACED' : 'REFUSED';
};

const findOpenExecution = async (executionId: string): Promise<TradeExecution | undefined> => {
  const [execution] = await db
    .select()
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.id, executionId), eq(tradeExecutions.status, 'open')))
    .limit(1);
  return execution;
};

export const resizeProtection = async ({ ctx, ...request }: ProtectionResizeRequest & { ctx: UserStreamContext }): Promise<ProtectionResizeOutcome> => {
  const { executionId, walletId, symbol } = request;
  try {
    await finishPendingLinkWrite(executionId);
    const execution = await findOpenExecution(executionId);
    if (!execution) return EXECUTION_NOT_OPEN;

    const stopLossPlan = planLeg('STOP_LOSS', execution, request);
    const takeProfitPlan = planLeg('TAKE_PROFIT', execution, request);
    const plans = [stopLossPlan, takeProfitPlan];
    const legsMovedMeanwhile = plans.filter(({ movedMeanwhile }) => movedMeanwhile).map(({ leg }) => leg);
    const movedLegs = legsMovedMeanwhile.length > 0 ? { legsMovedMeanwhile } : {};
    if (plans.every(({ price }) => !price)) return { ...NOTHING_PLACED, ...movedLegs };

    const wallet = await ctx.getCachedWallet(walletId);
    if (!wallet) return WALLET_NOT_READ;

    const quantity = parseFloat(execution.quantity);
    const findOrderInPlace = await readProtectionOrdersInPlace({ wallet, symbol, quantity, linkedOrders: plans.map(({ linked }) => linked) });
    const position: PositionToProtect = { wallet, execution, findOrderInPlace };
    const stopLoss = await placeLeg(stopLossPlan, position);
    const takeProfit = await placeLeg(takeProfitPlan, position);
    const placements = [stopLoss, takeProfit];

    const { missed } = await linkPlacedLegs({ executionId, symbol, legs: placedLegsOf(placements, position) });
    if (missed.length > 0) {
      logger.warn({ executionId, symbol, missed }, '[FuturesUserStream] Trade closed or changed during the resize, its new orders were cancelled');
      return { ...NOTHING_PLACED, ...movedLegs, reasonNotRun: LEG_CHANGED_MEANWHILE };
    }
    logger.info({ executionId, symbol, qty: quantity }, '[FuturesUserStream] Debounced SL/TP update after pyramid');

    return {
      executionOpen: true,
      ...movedLegs,
      stopLoss: outcomeOf(stopLoss),
      takeProfit: outcomeOf(takeProfit),
      refusals: await refusalsOf(placements, position),
    };
  } catch (error) {
    logger.error({ error: serializeError(error), executionId, symbol }, '[FuturesUserStream] Debounced SL/TP update failed');
    return { ...NOTHING_PLACED, reasonNotRun: serializeError(error) };
  }
};
