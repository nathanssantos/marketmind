import { calculateTotalFees } from '@marketmind/types';
import { calculatePnl } from '@marketmind/utils';
import { and, asc, desc, eq, ilike, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db';
import { orders, tradeExecutions, type TradeExecution, type Wallet } from '../../db/schema';
import { isNotAnEntryBeingSent } from '../../services/trading/intended-entry';
import { isPaperWallet } from '../../services/binance/binance-client';
import { isReduceOnlyRejected } from '../../services/binance/binance-errors';
import { createBinanceFuturesClient } from '../../services/binance/binance-futures-client';
import { getFuturesClient, getSpotClient } from '../../exchange';
import { walletQueries } from '../../services/database/walletQueries';
import { storedEntryFeeInQuoteAsset } from '../../services/wallets/commission-in-quote-asset';
import { emitPositionClose } from '../../services/income-events';
import { logger } from '../../logging/logger';
import { closeTradesOfGonePosition, type TradesClosedFromExchangeExit } from '../../services/position-sync/position-already-closed';
import { cancelAllProtectionOrders } from '../../services/protection/protection-orders';
import { entryAlreadyTriggered } from '../../services/trading/cancel-live-conditional-entry';
import { settleCancelledLiveEntry } from '../../services/trading/cancelled-live-entry';
import { closeInFull, type CloseTotals, type FuturesCloseResult } from '../../services/trading/close-in-full';
import { closeSpotTradeInTurn } from '../../services/spot/place-spot-order';
import { cancelWaitingSpotEntryInTurn } from '../../services/spot/waiting-spot-orders';
import { confirmOrderOfMovedEntry } from '../../services/trading/confirm-entry-in-doubt';
import { recordExitOrder, type FilledExitOrder } from '../../services/trading/exit-order-record';
import { bookEntriesAtClosedQuantity, holdsSide, readPositionToClose, readStepSizeToClose } from '../../services/trading/position-to-close';
import { storedProtectionOrdersOf } from '../../services/user-stream/cancel-exchange-orders';
import { cancelOrdersAfterClose } from '../../services/user-stream/orders-after-close';
import { protectedProcedure, router } from '../../trpc';
import { serializeError } from '../../utils/errors';
import { formatQuantityForBinance } from '../../utils/formatters';
import { badRequest, internalServerError, notFound } from '../../utils/trpc-errors';
import { closeExecutionAndBroadcast, emitPositionClosedEvents } from '../../services/wallets/wallet-broadcast';
import { isLiveBinanceFuturesWallet, isLiveBinanceSpotWallet, refreshLiveBinanceFuturesWalletBalance } from '../../services/wallets/wallet-snapshot';
import { closeAfterAShortWait, takeTurn, withWriteLock } from '../../services/executions/write-op-mutex';
import { cancelFuturesExecutionOrders, cancelSpotExecutionOrders } from './cancel-execution-helpers';
import { assertNotLiveSpot } from '../../utils/trading-validation';

const closeGoneTrades = (wallet: Wallet, execution: TradeExecution) =>
  closeTradesOfGonePosition({
    wallet,
    client: createBinanceFuturesClient(wallet),
    symbol: execution.symbol,
    side: execution.side,
  });

const cancelProtectionOfClosedTrades = async (wallet: Wallet, trades: TradeExecution[]): Promise<void> => {
  const [firstTrade] = trades;
  if (!firstTrade) return;
  const { walletId, symbol } = firstTrade;
  try {
    await cancelOrdersAfterClose({
      apiClient: createBinanceFuturesClient(wallet),
      walletId,
      symbol,
      orders: trades.flatMap(storedProtectionOrdersOf),
      closedEntryIds: trades.map(({ id }) => id),
      isCloseConfirmed: true,
      quickAttempts: 1,
    });
  } catch (error) {
    logger.error({ walletId, symbol, error: serializeError(error) }, 'Protection orders of the closed trades not cancelled');
  }
};

const closeTradesIfPositionIsGone = async (wallet: Wallet, execution: TradeExecution) => {
  const position = await getFuturesClient(wallet).getPosition(execution.symbol);
  return holdsSide(position, execution.side) ? null : closeGoneTrades(wallet, execution);
};

const CONDITIONAL_ENTRY_TYPES: ReadonlySet<string> = new Set(['STOP_MARKET', 'TAKE_PROFIT_MARKET']);

const settlesAsLiveLimitEntry = async (wallet: Wallet, execution: TradeExecution): Promise<boolean> => {
  const { status, marketType, symbol, entryOrderId, entryOrderType } = execution;
  const isLiveLimitEntry = !isPaperWallet(wallet) && status === 'pending' && marketType === 'FUTURES'
    && !CONDITIONAL_ENTRY_TYPES.has(entryOrderType ?? '');
  if (!entryOrderId || !isLiveLimitEntry) return false;
  await settleCancelledLiveEntry({ wallet, symbol, orderId: entryOrderId });
  return true;
};

const readTradeExecution = async ({ id, userId }: Pick<TradeExecution, 'id' | 'userId'>): Promise<TradeExecution> => {
  const [execution] = await db
    .select()
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.id, id), eq(tradeExecutions.userId, userId)))
    .limit(1);
  if (!execution) throw notFound('Trade execution');
  return execution;
};

const warnWhenTheEntryHasNoOrder = ({ id, symbol, entryOrderId }: TradeExecution): void => {
  if (!entryOrderId) logger.warn({ executionId: id, symbol }, 'Pending entry of a live wallet had no order id when it was cancelled');
};

const cancelRowStillHoldingItsOrder = async (
  { id, symbol, status, entryOrderId }: TradeExecution,
  changes: Partial<Pick<TradeExecution, 'closedAt'>> = {},
): Promise<void> => {
  const cancelled = await db
    .update(tradeExecutions)
    .set({
      ...changes,
      status: 'cancelled',
      updatedAt: new Date(),
      stopLossAlgoId: null,
      stopLossOrderId: null,
      takeProfitAlgoId: null,
      takeProfitOrderId: null,
      entryOrderId: null,
    })
    .where(
      and(
        eq(tradeExecutions.id, id),
        status ? eq(tradeExecutions.status, status) : isNull(tradeExecutions.status),
        entryOrderId ? eq(tradeExecutions.entryOrderId, entryOrderId) : isNull(tradeExecutions.entryOrderId),
      ),
    )
    .returning({ id: tradeExecutions.id });
  if (cancelled.length === 0) logger.warn({ executionId: id, symbol, status, entryOrderId }, 'Execution changed while its entry was cancelled - left as it is');
};

const summarizeExits = (trades: TradesClosedFromExchangeExit['trades']) => {
  const pnl = trades.reduce((sum, { exit }) => sum + exit.pnl, 0);
  const fees = trades.reduce((sum, { exit }) => sum + exit.totalFees, 0);
  const margin = trades.reduce(
    (sum, { execution }) => sum + (parseFloat(execution.entryPrice) * parseFloat(execution.quantity)) / (execution.leverage ?? 1), 0,
  );
  return {
    pnl: pnl.toString(),
    grossPnl: (pnl + fees).toString(),
    fees: fees.toString(),
    pnlPercent: (margin > 0 ? (pnl / margin) * 100 : 0).toFixed(2),
    exitPrice: (trades[0]?.exit.exitPrice ?? 0).toString(),
  };
};

const summarizeCloseInParts = ({ exitPrice, grossPnl, fees, margin }: CloseTotals) => ({
  pnl: (grossPnl - fees).toString(),
  grossPnl: grossPnl.toString(),
  fees: fees.toString(),
  pnlPercent: (margin > 0 ? ((grossPnl - fees) / margin) * 100 : 0).toFixed(2),
  exitPrice: exitPrice.toString(),
});

const isSettledAsSpotEntry = (wallet: Wallet, { entryOrderId }: TradeExecution): boolean => entryOrderId !== null && isLiveBinanceSpotWallet(wallet);

const cancelLiveExecutionOrders = async (execution: TradeExecution, wallet: Wallet): Promise<void> => {
  if (execution.marketType === 'FUTURES') return cancelFuturesExecutionOrders(execution, wallet);
  if (!isLiveBinanceSpotWallet(wallet)) return cancelSpotExecutionOrders(execution, wallet);
  if (execution.entryOrderId) await cancelWaitingSpotEntryInTurn({ wallet, symbol: execution.symbol, executionId: execution.id });
};

const summarizeSpotClose = ({ pnl, fees, pnlPercent, exitPrice, exitOrderId }: TradeExecution) => ({
  pnl: pnl ?? '0',
  grossPnl: (parseFloat(pnl ?? '0') + parseFloat(fees ?? '0')).toString(),
  fees: fees ?? '0',
  pnlPercent: parseFloat(pnlPercent ?? '0').toFixed(2),
  exitPrice: exitPrice ?? '0',
  exitOrderId,
  leverage: 1,
});

export const executionsRouter = router({
  getTradeExecutions: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
        symbol: z.string().optional(),
        search: z.string().optional(),
        status: z.enum(['pending', 'open', 'closed', 'cancelled']).optional(),
        limit: z.number().min(1).max(500).default(50),
        offset: z.number().min(0).default(0),
      })
    )
    .query(async ({ input, ctx }) => {
      const whereConditions = [
        eq(tradeExecutions.userId, ctx.user.id),
        eq(tradeExecutions.walletId, input.walletId),
        isNotAnEntryBeingSent,
      ];

      if (input.symbol) whereConditions.push(eq(tradeExecutions.symbol, input.symbol));
      if (input.search) whereConditions.push(ilike(tradeExecutions.symbol, `%${input.search}%`));
      if (input.status) whereConditions.push(eq(tradeExecutions.status, input.status));

      const executions = await ctx.db
        .select()
        .from(tradeExecutions)
        .where(and(...whereConditions))
        .orderBy(desc(tradeExecutions.openedAt))
        .limit(input.limit)
        .offset(input.offset);

      return executions;
    }),

  closeTradeExecution: protectedProcedure
    .input(
      z.object({
        id: z.string(),
        exitPrice: z.string().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const turn = takeTurn();
      const requested = await readTradeExecution({ id: input.id, userId: ctx.user.id });

      // Serialize close+create+reverse on the same (walletId, symbol)
      // so a rapid "close LONG, open SHORT" sequence doesn't race
      // against itself. The mutex queues the second operation until
      // the first has finished its full DB write path. Closes the
      // 2026-05-08 incident: user did close+open in <13s, neither
      // hit the user-stream cleanly, DB stayed on the first op's
      // partial state.
      const { walletId, symbol, status, marketType } = requested;
      const canOnlyReduceThePosition = status === 'open' && marketType === 'FUTURES' && isLiveBinanceFuturesWallet(await walletQueries.getById(walletId));
      const runInTurn = <T>(run: () => Promise<T>): Promise<T> => (canOnlyReduceThePosition
        ? closeAfterAShortWait({ walletId, symbol, turn, run })
        : withWriteLock(walletId, symbol, run));

      return runInTurn(async () => {

      await confirmOrderOfMovedEntry(requested);
      const execution = await readTradeExecution({ id: input.id, userId: ctx.user.id });
      if (requested.status === 'pending' && execution.status === 'open') throw entryAlreadyTriggered();

      if (execution.status !== 'open' && execution.status !== 'pending') {
        throw badRequest('Trade execution is not open or pending');
      }

      const wallet = await walletQueries.getById(execution.walletId);
      const isLiveSpot = isLiveBinanceSpotWallet(wallet);
      if (execution.status === 'open' && !isLiveSpot) assertNotLiveSpot(wallet, execution.marketType);

      const shouldExecuteReal = !isPaperWallet(wallet);
      const isFutures = execution.marketType === 'FUTURES';
      const leverage = execution.leverage ?? 1;

      if (execution.status === 'pending') {
        logger.info({
          executionId: execution.id,
          symbol: execution.symbol,
          entryOrderId: execution.entryOrderId,
          stopLossOrderId: execution.stopLossOrderId,
          takeProfitOrderId: execution.takeProfitOrderId,
          marketType: execution.marketType,
        }, 'Cancelling pending execution and associated orders');

        if (shouldExecuteReal) {
          warnWhenTheEntryHasNoOrder(execution);
          await cancelLiveExecutionOrders(execution, wallet);
        }

        if (isPaperWallet(wallet) && execution.entryOrderId) {
          await ctx.db
            .update(orders)
            .set({ status: 'CANCELED', updateTime: Date.now() })
            .where(and(eq(orders.walletId, execution.walletId), eq(orders.orderId, execution.entryOrderId), eq(orders.status, 'NEW')));
        }

        if (!isSettledAsSpotEntry(wallet, execution) && !(await settlesAsLiveLimitEntry(wallet, execution))) {
          await cancelRowStillHoldingItsOrder(execution, { closedAt: new Date() });

          emitPositionClosedEvents({
            walletId: execution.walletId,
            execution,
            exitPrice: parseFloat(execution.entryPrice ?? '0'),
            pnl: 0,
            pnlPercent: 0,
            exitReason: 'MANUAL_CANCEL',
          });
        }

        const openExecutionsAfterCancel = await ctx.db
          .select()
          .from(tradeExecutions)
          .where(and(
            eq(tradeExecutions.walletId, execution.walletId),
            eq(tradeExecutions.userId, ctx.user.id),
            eq(tradeExecutions.status, 'open'),
          ));

        return {
          pnl: '0',
          grossPnl: '0',
          fees: '0',
          pnlPercent: '0.00',
          exitOrderId: null,
          exitPrice: '0',
          cancelled: true,
          walletId: execution.walletId,
          openExecutions: openExecutionsAfterCancel,
        };
      }

      const siblingExecutions = isFutures
        ? await ctx.db
            .select()
            .from(tradeExecutions)
            .where(
              and(
                eq(tradeExecutions.walletId, execution.walletId),
                eq(tradeExecutions.symbol, execution.symbol),
                eq(tradeExecutions.side, execution.side),
                eq(tradeExecutions.status, 'open'),
                eq(tradeExecutions.marketType, 'FUTURES')
              )
            )
            .orderBy(asc(tradeExecutions.openedAt), asc(tradeExecutions.id))
        : [execution];

      const listOpenExecutions = () => ctx.db
        .select()
        .from(tradeExecutions)
        .where(and(
          eq(tradeExecutions.walletId, execution.walletId),
          eq(tradeExecutions.userId, ctx.user.id),
          eq(tradeExecutions.status, 'open'),
        ));

      if (isLiveSpot) {
        const closed = await closeSpotTradeInTurn(wallet, execution);
        return {
          ...summarizeSpotClose(closed),
          marketType: execution.marketType,
          walletId: execution.walletId,
          openExecutions: await listOpenExecutions(),
        };
      }

      const allExecutionsToClose = siblingExecutions.length > 0 ? siblingExecutions : [execution];
      const totalQty = allExecutionsToClose.reduce((sum, e) => sum + parseFloat(e.quantity), 0);

      const describeGoneClose = async (gone: TradesClosedFromExchangeExit) => ({
        ...summarizeExits(gone.trades),
        exitOrderId: null,
        leverage,
        marketType: execution.marketType,
        walletId: execution.walletId,
        openExecutions: await listOpenExecutions(),
      });

      const describeCloseInParts = async ({ outcome, orders: [firstOrder, secondOrder] }: FuturesCloseResult, totals: CloseTotals) => {
        const gone = outcome === 'REST_ALREADY_GONE' ? await closeGoneTrades(wallet, execution) : null;
        if (!gone) await refreshLiveBinanceFuturesWalletBalance({ db: ctx.db }, wallet);
        return {
          ...summarizeCloseInParts(totals),
          exitOrderId: (secondOrder ?? firstOrder).orderId,
          leverage,
          marketType: execution.marketType,
          walletId: execution.walletId,
          openExecutions: await listOpenExecutions(),
        };
      };

      const closesTheExchangeSize = isFutures && isLiveBinanceFuturesWallet(wallet);
      const position = closesTheExchangeSize
        ? await readPositionToClose({
            symbol: execution.symbol,
            read: () => getFuturesClient(wallet).getPosition(execution.symbol),
          })
        : null;

      if (closesTheExchangeSize && !holdsSide(position, execution.side)) {
        const gone = await closeGoneTrades(wallet, execution);
        if (!gone) throw notFound('Open position for this symbol');
        return describeGoneClose(gone);
      }

      const quantityToClose = position ? Math.abs(parseFloat(position.positionAmt)) : totalQty;
      let exitPrice = input.exitPrice ? parseFloat(input.exitPrice) : 0;
      let exitOrderId: string | null = null;
      let exitOrder: FilledExitOrder | null = null;
      let protectionCancellation: Promise<unknown> = Promise.resolve();

      if (shouldExecuteReal) {
        try {
          const orderSide = execution.side === 'LONG' ? 'SELL' : 'BUY';
          const marketType = execution.marketType!;

          const cancelProtectionOrders = (): Promise<unknown> => closesTheExchangeSize ? cancelProtectionOfClosedTrades(wallet, allExecutionsToClose) : Promise.allSettled(
            allExecutionsToClose.map((exec) =>
              cancelAllProtectionOrders({
                wallet,
                symbol: exec.symbol,
                marketType,
                stopLossAlgoId: exec.stopLossAlgoId,
                stopLossOrderId: exec.stopLossOrderId,
                takeProfitAlgoId: exec.takeProfitAlgoId,
                takeProfitOrderId: exec.takeProfitOrderId,
              })
            )
          );

          if (isFutures) {
            const client = getFuturesClient(wallet);
            const stepSize = await readStepSizeToClose(execution.symbol);

            const submit = (order: { quantity: string; newClientOrderId?: string }) => client.submitOrder({
              symbol: execution.symbol,
              side: orderSide,
              type: 'MARKET',
              reduceOnly: true,
              newOrderRespType: 'RESULT',
              ...order,
            });
            const closeResult = position
              ? await closeInFull({
                  wallet,
                  getClient: () => createBinanceFuturesClient(wallet),
                  symbol: execution.symbol,
                  position,
                  stepSize,
                  readPosition: () => client.getPosition(execution.symbol),
                  submit,
                })
              : null;
            if (closeResult?.closedInParts) return await describeCloseInParts(closeResult, closeResult.closedInParts);
            const order = closeResult?.orders[0] ?? await submit({ quantity: formatQuantityForBinance(quantityToClose, stepSize) });

            protectionCancellation = cancelProtectionOrders();
            exitOrderId = order.orderId;
            exitOrder = order;
            const filledPrice = parseFloat(order.avgPrice?.toString() || order.price?.toString() || '0');
            if (filledPrice > 0) exitPrice = filledPrice;

          } else {
            await cancelProtectionOrders();
            const client = getSpotClient(wallet);

            const order = await client.submitOrder({
              symbol: execution.symbol,
              side: orderSide,
              type: 'MARKET',
              quantity: totalQty,
            });

            exitOrderId = order.orderId;
            exitOrder = order;
            const filledPrice = order.price ? parseFloat(order.price) : 0;
            if (filledPrice > 0) exitPrice = filledPrice;
          }

          logger.info({
            executionId: execution.id,
            orderId: exitOrderId,
            symbol: execution.symbol,
            side: orderSide,
            quantity: quantityToClose,
            storedQuantity: totalQty,
            executionCount: allExecutionsToClose.length,
            exitPrice,
            marketType: execution.marketType,
            leverage,
          }, 'Manual close: Binance exit order executed for all sibling executions');
        } catch (error) {
          logger.error({
            executionId: execution.id,
            error: serializeError(error),
          }, 'Failed to execute Binance exit order');

          const gone = closesTheExchangeSize && isReduceOnlyRejected(error)
            ? await closeTradesIfPositionIsGone(wallet, execution).catch((readError: unknown) => {
                logger.warn({ executionId: execution.id, error: serializeError(readError) }, 'Could not confirm on the exchange that the position is gone');
                return null;
              })
            : null;
          if (gone) {
            return describeGoneClose(gone);
          }

          throw internalServerError(
            error instanceof Error ? error.message : 'Failed to execute exit order on Binance',
            error,
          );
        }
      } else {
        if (!input.exitPrice) {
          throw badRequest('Exit price is required for paper trading');
        }
        logger.info({
          executionId: execution.id,
          walletType: wallet.walletType,
          marketType: execution.marketType,
          leverage,
          executionCount: allExecutionsToClose.length,
        }, 'Manual close: Paper mode - simulating exit');
      }

      const marketType = isFutures ? 'FUTURES' : 'SPOT';
      if (exitOrder) await recordExitOrder({ wallet, marketType, order: exitOrder });

      const storedEntries = allExecutionsToClose.map(({ entryPrice, quantity }) => ({
        entryPrice: parseFloat(entryPrice),
        quantity: parseFloat(quantity),
      }));
      const bookedEntries = position && exitOrder
        ? bookEntriesAtClosedQuantity({
            symbol: execution.symbol,
            entries: storedEntries,
            closedQuantity: parseFloat(exitOrder.executedQty ?? '0') || quantityToClose,
            exchangeEntryPrice: position.entryPrice,
          })
        : storedEntries;

      let totalMargin = 0;
      let totalNetPnl = 0;
      let totalGrossPnl = 0;
      let totalAllFees = 0;
      const paperCloseEmits: {
        executionId: string;
        userId: string;
        symbol: string;
        grossPnl: number;
        totalFees: number;
        accumulatedFunding: number;
      }[] = [];

      const exchangeReportsBalance = isLiveBinanceFuturesWallet(wallet);

      for (const [index, exec] of allExecutionsToClose.entries()) {
        const stored = storedEntries[index]!;
        const { entryPrice: execEntryPrice, quantity: execQty } = bookedEntries[index] ?? stored;
        const execLeverage = exec.leverage ?? 1;

        const accumulatedFunding = parseFloat(exec.accumulatedFunding ?? '0');
        const paidEntryFee = storedEntryFeeInQuoteAsset(exec);
        const { exitFee } = calculateTotalFees(0, exitPrice * execQty, { marketType });
        const { grossPnl, totalFees, netPnl, pnlPercent } = calculatePnl({
          entryPrice: execEntryPrice,
          exitPrice,
          quantity: execQty,
          side: exec.side,
          marketType,
          leverage: execLeverage,
          accumulatedFunding,
          ...(paidEntryFee > 0 ? { entryFee: paidEntryFee, exitFee } : {}),
        });

        totalMargin += (execEntryPrice * execQty) / leverage;
        totalNetPnl += netPnl;
        totalGrossPnl += grossPnl;
        totalAllFees += totalFees;

        const existingPartialPnl = parseFloat(exec.partialClosePnl ?? '0');
        const finalPnl = netPnl + existingPartialPnl;

        await closeExecutionAndBroadcast(exec, {
          exitPrice,
          exitOrderId,
          exitReason: 'MANUAL_CLOSE',
          exitSource: 'MANUAL',
          pnl: finalPnl,
          pnlPercent,
          fees: totalFees,
          ...(execQty !== stored.quantity ? { quantity: execQty } : {}),
          ...(execEntryPrice !== stored.entryPrice ? { entryPrice: execEntryPrice } : {}),
        }, { exchangeReportsBalance });

        paperCloseEmits.push({
          executionId: exec.id,
          userId: ctx.user.id,
          symbol: exec.symbol,
          grossPnl,
          totalFees,
          accumulatedFunding,
        });
      }

      if (exchangeReportsBalance) await refreshLiveBinanceFuturesWalletBalance({ db: ctx.db }, wallet);

      await protectionCancellation;

      // Toast emits — UX-specific, kept inline (not in helper).
      for (const emit of paperCloseEmits) {
        await emitPositionClose({
          wallet,
          execution: { id: emit.executionId, userId: emit.userId, symbol: emit.symbol },
          grossPnl: emit.grossPnl,
          totalFees: emit.totalFees,
          accumulatedFunding: emit.accumulatedFunding,
        });
      }

      const totalPnlPercent = totalMargin > 0 ? (totalNetPnl / totalMargin) * 100 : 0;

      const openExecutionsAfterClose = await listOpenExecutions();

      if (shouldExecuteReal && isFutures) {
        // Phase 6 (binance audit): POSITIONS no longer cached; OPEN_ORDERS
        // is DB-backed (Phase 5) and self-syncs via the WS handler. No
        // invalidation needed — both refetches see fresh state.
      }

      return {
        pnl: totalNetPnl.toString(),
        grossPnl: totalGrossPnl.toString(),
        fees: totalAllFees.toString(),
        pnlPercent: totalPnlPercent.toFixed(2),
        exitOrderId,
        exitPrice: exitPrice.toString(),
        leverage: isFutures ? leverage : undefined,
        marketType: execution.marketType,
        walletId: execution.walletId,
        openExecutions: openExecutionsAfterClose,
      };
      });
    }),

  cancelTradeExecution: protectedProcedure
    .input(
      z.object({
        id: z.string(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const requested = await readTradeExecution({ id: input.id, userId: ctx.user.id });

      return withWriteLock(requested.walletId, requested.symbol, async () => {
        await confirmOrderOfMovedEntry(requested);
        const execution = await readTradeExecution({ id: input.id, userId: ctx.user.id });
        const wallet = await walletQueries.findById(execution.walletId);

        if (wallet && !isPaperWallet(wallet)) {
          if (execution.status === 'open') throw entryAlreadyTriggered();
          if (execution.status !== 'pending') throw badRequest('Trade execution is not open or pending');

          warnWhenTheEntryHasNoOrder(execution);
          await cancelLiveExecutionOrders(execution, wallet);
        }

        const isSettled = wallet && (isSettledAsSpotEntry(wallet, execution) || await settlesAsLiveLimitEntry(wallet, execution));
        if (!isSettled) await cancelRowStillHoldingItsOrder(execution);

        const openExecutionsAfterCancel = await ctx.db
          .select()
          .from(tradeExecutions)
          .where(and(
            eq(tradeExecutions.walletId, execution.walletId),
            eq(tradeExecutions.userId, ctx.user.id),
            eq(tradeExecutions.status, 'open'),
          ));

        return { success: true, walletId: execution.walletId, openExecutions: openExecutionsAfterCancel };
      });
    }),
});
