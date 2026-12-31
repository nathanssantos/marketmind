import type { USDMClient } from 'binance';
import type { TradeExecution } from '../../db/schema';
import { logger, serializeError } from '../../logging/logger';
import { getMinNotionalFilterService } from '../auto-trading/min-notional-filter';
import { BinanceIpBannedError } from '../binance/binance-api-cache';
import type { FuturesAlgoOrder } from '../binance/binance-futures-client';
import { binancePriceStreamService } from '../binance/binance-price-stream';
import { wasCancelledByTheApp } from '../executions/app-cancelled-orders';
import { clearProtectionOrderIds, syncProtectionOrderIdFromExchange } from '../executions/execution-manager';
import { isSideHeld } from '../user-stream/symbol-held';
import { linkOpenOrdersToEmptyLegs, type EmptyLegsRequest } from './order-sync-empty-legs';
import { assignProtectionOrders, protectionPriceMatchesExchange } from './order-sync-matching';
import type { FixedOrder, MismatchedOrder, OrderSyncResult } from './order-sync-types';
import { notifyProtectionGoneOnce, readProtectionDisappearance, wasProtectionReported, type ProtectionDisappearance } from './order-sync-vanished-protection';

type ProtectionOrderType = 'STOP_MARKET' | 'TAKE_PROFIT_MARKET';

const LEGS = [
  { field: 'stopLoss', idField: 'stopLossAlgoId', type: 'STOP_MARKET', label: 'SL' },
  { field: 'takeProfit', idField: 'takeProfitAlgoId', type: 'TAKE_PROFIT_MARKET', label: 'TP' },
] as const;

type Leg = (typeof LEGS)[number];

export interface LinkedLegsCheck {
  client: USDMClient;
  result: OrderSyncResult;
  shouldFix: boolean;
  openAlgoOrders: readonly FuturesAlgoOrder[];
  symbolsWithPosition: ReadonlySet<string>;
  algoOrdersSeenOpen: ReadonlySet<string>;
}

interface LinkedLeg {
  check: LinkedLegsCheck;
  position: TradeExecution;
  leg: Leg;
  algoId: string;
}

interface OrderToAdopt extends LinkedLeg {
  order: FuturesAlgoOrder;
  appliedLog: string;
}

const findOpenOrder = ({ openAlgoOrders }: Pick<LinkedLegsCheck, 'openAlgoOrders'>, { algoId, symbol, type }: { algoId: string; symbol: string; type: ProtectionOrderType }): FuturesAlgoOrder | undefined =>
  openAlgoOrders.find((order) => order.symbol === symbol && order.algoId === algoId && order.type === type);

const recordProtectionFix = ({ result, written, appliedLog, fix }: {
  result: OrderSyncResult;
  written: boolean;
  appliedLog: string;
  fix: FixedOrder;
}): void => {
  if (!written) {
    logger.info(fix, '[OrderSync] Protection changed since the snapshot — fix skipped');
    return;
  }

  result.fixedOrders.push(fix);
  logger.info(fix, appliedLog);
};

const isProtectionPriceInSync = async ({ symbol, storedPrice, exchangeTriggerPrice }: {
  symbol: string;
  storedPrice: number;
  exchangeTriggerPrice: number;
}): Promise<boolean> => {
  if (protectionPriceMatchesExchange({ storedPrice, exchangeTriggerPrice })) return true;

  const symbolFilters = await getMinNotionalFilterService().getSymbolFilters('FUTURES');
  return protectionPriceMatchesExchange({
    storedPrice,
    exchangeTriggerPrice,
    tickSize: symbolFilters.get(symbol)?.tickSize,
  });
};

const adoptOrder = async ({ check: { result }, position, leg: { field }, algoId, order, appliedLog }: OrderToAdopt): Promise<void> => {
  const written = await syncProtectionOrderIdFromExchange(
    position.id,
    field,
    order.algoId,
    parseFloat(order.triggerPrice ?? '0'),
    { [field]: algoId }
  );
  recordProtectionFix({
    result,
    written,
    appliedLog,
    fix: {
      executionId: position.id,
      symbol: position.symbol,
      field,
      oldAlgoId: algoId,
      oldTriggerPrice: position[field],
      newAlgoId: order.algoId,
      newTriggerPrice: order.triggerPrice ?? '',
    },
  });
};

const readWhetherToReport = async ({ client, position: { walletId, symbol, side }, algoId, disappearance }: {
  client: USDMClient;
  position: TradeExecution;
  algoId: string;
  disappearance: ProtectionDisappearance;
}): Promise<'NEEDED' | 'NOT_NEEDED' | 'NOT_CONFIRMED'> => {
  if (disappearance === 'NOT_CONFIRMED') return 'NOT_CONFIRMED';
  if (disappearance === 'TRIGGERED' || wasCancelledByTheApp({ symbol, orderId: algoId })) return 'NOT_NEEDED';
  if (disappearance === 'WHILE_THE_APP_WAS_CLOSED') return 'NEEDED';
  try {
    return await isSideHeld({ apiClient: client, walletId, symbol, side }) ? 'NEEDED' : 'NOT_NEEDED';
  } catch (error) {
    logger.warn({ walletId, symbol, algoId, error: serializeError(error) }, '[OrderSync] Position of a vanished protection order could not be read — link kept');
    return 'NOT_CONFIRMED';
  }
};

const clearVanishedProtection = async ({ check, position, leg: { field, label }, algoId }: LinkedLeg): Promise<void> => {
  const { client, result, symbolsWithPosition, algoOrdersSeenOpen } = check;
  const disappearance = await readProtectionDisappearance({ client, algoId, seenOpenByThisProcess: algoOrdersSeenOpen.has(algoId) });
  const report = symbolsWithPosition.has(position.symbol) ? await readWhetherToReport({ client, position, algoId, disappearance }) : 'NOT_NEEDED';
  if (disappearance === 'NOT_CONFIRMED' || report === 'NOT_CONFIRMED') return;

  const written = await clearProtectionOrderIds(position.id, field, { [field]: algoId });
  if (written) binancePriceStreamService.invalidateExecutionCache(position.symbol);
  recordProtectionFix({
    result,
    written,
    appliedLog: `[OrderSync] Cleared stale ${label} order ID (no matching order on exchange)`,
    fix: {
      executionId: position.id,
      symbol: position.symbol,
      field,
      oldAlgoId: algoId,
      oldTriggerPrice: position[field],
      newAlgoId: '',
      newTriggerPrice: '',
    },
  });

  if (written && report === 'NEEDED') notifyProtectionGoneOnce({ position, field, orderId: algoId });
};

const fixOrReport = async ({ check, position, leg: { field }, algoId }: LinkedLeg, { fix, failureLog, mismatch }: {
  fix: () => Promise<void>;
  failureLog: string;
  mismatch: Pick<MismatchedOrder, 'dbValue' | 'exchangeAlgoId' | 'exchangeTriggerPrice'>;
}): Promise<void> => {
  if (check.shouldFix) {
    try {
      await fix();
      return;
    } catch (fixError) {
      logger.warn({ executionId: position.id, error: serializeError(fixError) }, failureLog);
    }
  }
  check.result.mismatchedOrders.push({ executionId: position.id, symbol: position.symbol, field, dbAlgoId: algoId, ...mismatch });
};

const checkMissingOrder = async (linkedLeg: LinkedLeg, orderToAdopt: FuturesAlgoOrder | undefined): Promise<void> => {
  const { position, leg: { field, label } } = linkedLeg;
  const storedPrice = position[field];
  await fixOrReport(linkedLeg, {
    fix: () => orderToAdopt
      ? adoptOrder({ ...linkedLeg, order: orderToAdopt, appliedLog: `[OrderSync] Auto-fixed ${label} order ID from exchange` })
      : clearVanishedProtection(linkedLeg),
    failureLog: orderToAdopt ? `[OrderSync] Failed to auto-fix ${label} order` : `[OrderSync] Failed to clear ${label} order ID`,
    mismatch: { dbValue: storedPrice ? parseFloat(storedPrice) : null, exchangeAlgoId: null, exchangeTriggerPrice: null },
  });
};

const checkTriggerPrice = async (linkedLeg: LinkedLeg, order: FuturesAlgoOrder): Promise<void> => {
  const { position, leg: { field, label } } = linkedLeg;
  const storedPrice = position[field] ? parseFloat(position[field]) : 0;
  const exchangeTriggerPrice = parseFloat(order.triggerPrice ?? '0');
  if (await isProtectionPriceInSync({ symbol: position.symbol, storedPrice, exchangeTriggerPrice })) return;

  await fixOrReport(linkedLeg, {
    fix: () => adoptOrder({ ...linkedLeg, order, appliedLog: `[OrderSync] Auto-fixed ${label} trigger price from exchange` }),
    failureLog: `[OrderSync] Failed to auto-fix ${label} trigger price`,
    mismatch: { dbValue: storedPrice, exchangeAlgoId: order.algoId, exchangeTriggerPrice: order.triggerPrice ?? null },
  });
};

export const checkLinkedLegs = async ({ trades, adoption, ...check }: LinkedLegsCheck & {
  trades: readonly TradeExecution[];
  adoption: { orders: readonly FuturesAlgoOrder[]; linkedAlgoIds: ReadonlySet<string> };
}): Promise<void> => {
  const legs = LEGS.map((leg) => ({
    leg,
    orderToAdoptByTradeId: assignProtectionOrders({
      ...adoption,
      type: leg.type,
      trades: trades.filter((trade) => {
        const algoId = trade[leg.idField];
        return algoId && !findOpenOrder(check, { algoId, symbol: trade.symbol, type: leg.type });
      }),
    }),
  }));

  for (const position of trades) {
    for (const { leg, orderToAdoptByTradeId } of legs) {
      const algoId = position[leg.idField];
      if (!algoId) continue;
      const linkedLeg: LinkedLeg = { check, position, leg, algoId };
      const openOrder = findOpenOrder(check, { algoId, symbol: position.symbol, type: leg.type });
      if (openOrder) await checkTriggerPrice(linkedLeg, openOrder);
      else await checkMissingOrder(linkedLeg, orderToAdoptByTradeId.get(position.id));
    }
  }
};

export const reportProtectionGoneFrom = async ({ client, trades, openAlgoOrders, algoOrdersSeenOpen }: Pick<LinkedLegsCheck, 'client' | 'openAlgoOrders' | 'algoOrdersSeenOpen'> & {
  trades: readonly TradeExecution[];
}): Promise<void> => {
  for (const position of trades) {
    for (const { field, idField, type } of LEGS) {
      const algoId = position[idField];
      if (!algoId || wasProtectionReported({ walletId: position.walletId, orderId: algoId })) continue;
      if (findOpenOrder({ openAlgoOrders }, { algoId, symbol: position.symbol, type })) continue;
      const disappearance = await readProtectionDisappearance({ client, algoId, seenOpenByThisProcess: algoOrdersSeenOpen.has(algoId) });
      const report = await readWhetherToReport({ client, position, algoId, disappearance });
      if (report === 'NEEDED') notifyProtectionGoneOnce({ position, field, orderId: algoId });
    }
  }
};

export const linkEmptyLegs = async ({ result, ...request }: { result: OrderSyncResult } & Omit<EmptyLegsRequest, 'walletId'>): Promise<void> => {
  try {
    const { links } = await linkOpenOrdersToEmptyLegs({ ...request, walletId: result.walletId });
    for (const { trade, field, order } of links) {
      recordProtectionFix({
        result,
        written: true,
        appliedLog: '[OrderSync] Open order on the exchange linked to the trade that had no order on that leg',
        fix: {
          executionId: trade.id,
          symbol: trade.symbol,
          field,
          oldAlgoId: null,
          oldTriggerPrice: trade[field],
          newAlgoId: order.algoId,
          newTriggerPrice: order.triggerPrice ?? '',
        },
      });
    }
  } catch (error) {
    if (error instanceof BinanceIpBannedError) throw error;
    logger.warn({ walletId: result.walletId, error: serializeError(error) }, '[OrderSync] Trades without a stop or target could not be checked against the open orders');
  }
};
