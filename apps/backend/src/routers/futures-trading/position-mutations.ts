import { checkEntryLevels } from '@marketmind/risk';
import type { FuturesOrder, FuturesPosition } from '@marketmind/types';
import { calculateLiquidationPrice } from '@marketmind/types';

import { calculatePnl } from '@marketmind/utils';
import { TRPCError } from '@trpc/server';
import type { USDMClient } from 'binance';
import { and, eq } from 'drizzle-orm';
import { badRequest, conflict, internalServerError, notFound } from '../../utils/trpc-errors';
import { assertFuturesWallet, assertNotLiveSpot } from '../../utils/trading-validation';
import { z } from 'zod';
import { TRADING_CONFIG } from '../../constants';
import type { db as dbType } from '../../db';
import { orders, positions, tradeExecutions, wallets, type Wallet } from '../../db/schema';
import { mapBinanceErrorToTRPC } from '../../services/binance/binance-error-handler';
import { isReduceOnlyRejected } from '../../services/binance/binance-errors';
import {
  createBinanceFuturesClient,
  getPosition,
  isPaperWallet,
  submitFuturesOrder,
} from '../../services/binance/binance-futures-client';
import { getBinanceFuturesDataService } from '../../services/binance/binance-futures-data';
import { walletQueries } from '../../services/database/walletQueries';
import { logger, serializeError } from '../../logging/logger';
import { getMinNotionalFilterService } from '../../services/auto-trading/min-notional-filter';
import { closeTradesOfGonePosition } from '../../services/position-sync/position-already-closed';
import { positionSyncService } from '../../services/position-sync/position-sync';
import { closeInFull, sideOf, type FuturesCloseResult } from '../../services/trading/close-in-full';
import { refuseEntryPassedByAClose } from '../../services/trading/entry-behind-close';
import { holdsSide, readPositionToClose, readStepSizeToClose } from '../../services/trading/position-to-close';
import { cancelOpenOrdersOfTheApp, isSymbolFlatOnExchange, readFinalExecutedQuantity } from '../../services/trading/reverse-live-position';
import { SubmitOutcomeUnreadError } from '../../services/trading/submit-outcome-recovery';
import { cancelOrdersAfterClose, readOrdersToCancelAfterClose } from '../../services/user-stream/orders-after-close';
import { closeExecutionAndBroadcast, incrementWalletBalanceAndBroadcast } from '../../services/wallets/wallet-broadcast';
import { syncLiveWalletSnapshot } from '../../services/wallets/wallet-snapshot';
import { closeAfterAShortWait, takeTurn, withWriteLock } from '../../services/executions/write-op-mutex';
import { protectedProcedure, router } from '../../trpc';
import { formatQuantityForBinance } from '../../utils/formatters';
import { generateEntityId } from '../../utils/id';

const liveReverseInFlight = new Set<string>();

const NEW_SIDE_MAY_BE_OPEN = 'The position was closed. Binance did not confirm the new one, and it may be open. Check Binance before you try again.';

const listOpenExecutions = (ctx: { db: typeof dbType; user: { id: string } }, walletId: string) =>
  ctx.db.select().from(tradeExecutions)
    .where(and(
      eq(tradeExecutions.walletId, walletId),
      eq(tradeExecutions.userId, ctx.user.id),
      eq(tradeExecutions.status, 'open'),
    ));

const closeLivePosition = async ({ wallet, client, symbol, position }: {
  wallet: Wallet;
  client: USDMClient;
  symbol: string;
  position: FuturesPosition;
}): Promise<{ outcome: FuturesCloseResult['outcome']; order: FuturesOrder } | null> => {
  const closed = await closeInFull({
    wallet,
    getClient: () => client,
    symbol,
    position,
    stepSize: await readStepSizeToClose(symbol),
    readPosition: () => getPosition(client, symbol),
    submit: (order) => submitFuturesOrder(client, {
      symbol,
      side: sideOf(position) === 'LONG' ? 'SELL' : 'BUY',
      type: 'MARKET',
      reduceOnly: true,
      ...order,
    }),
  }).catch(async (error: unknown) => {
    if (!isReduceOnlyRejected(error)) throw error;
    const positionLeft = await readPositionToClose({ symbol, read: () => getPosition(client, symbol) });
    if (holdsSide(positionLeft, sideOf(position))) throw error;
    return null;
  });
  if (!closed) return null;

  const { outcome, orders: [firstOrder, secondOrder] } = closed;
  if (outcome === 'REST_ALREADY_GONE') await closeTradesOfGonePosition({ wallet, client, symbol });
  return { outcome, order: secondOrder ?? firstOrder };
};

export const positionMutationsRouter = router({
  createPosition: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
        symbol: z.string(),
        side: z.enum(['LONG', 'SHORT']),
        entryPrice: z.string(),
        entryQty: z.string(),
        stopLoss: z.string().optional(),
        takeProfit: z.string().optional(),
        setupId: z.string().optional(),
        leverage: z.number().min(1).max(125).optional(),
        marginType: z.enum(['ISOLATED', 'CROSSED']).optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      assertFuturesWallet(await walletQueries.getByIdAndUser(input.walletId, ctx.user.id));

      const leverage = input.leverage ?? 1;

      if (input.stopLoss && input.takeProfit) {
        const entryPrice = parseFloat(input.entryPrice);
        const stopLoss = parseFloat(input.stopLoss);
        const takeProfit = parseFloat(input.takeProfit);

        const { rewardToRisk: riskRewardRatio, refusal } = checkEntryLevels({
          side: input.side, entryPrice, stopLoss, takeProfit, minRewardToRisk: TRADING_CONFIG.MIN_RISK_REWARD_RATIO,
        });

        if (riskRewardRatio === null) {
          throw badRequest('Invalid stop loss - stop loss must be below entry for LONG or above entry for SHORT');
        }

        if (refusal) {
          throw badRequest(
            `Risk/reward ratio (${riskRewardRatio.toFixed(2)}:1) is below minimum required (${TRADING_CONFIG.MIN_RISK_REWARD_RATIO}:1)`,
          );
        }

        logger.info({
          symbol: input.symbol,
          side: input.side,
          leverage,
          riskRewardRatio: riskRewardRatio.toFixed(2),
        }, '✓ Risk/Reward ratio validated for futures position');
      }

      const positionId = generateEntityId();
      const entryPrice = parseFloat(input.entryPrice);
      const liquidationPrice = calculateLiquidationPrice({
        entryPrice,
        quantity: parseFloat(input.entryQty),
        leverage,
        side: input.side,
      });

      await ctx.db.insert(positions).values({
        id: positionId,
        userId: ctx.user.id,
        walletId: input.walletId,
        symbol: input.symbol,
        side: input.side,
        entryPrice: input.entryPrice,
        entryQty: input.entryQty,
        currentPrice: input.entryPrice,
        stopLoss: input.stopLoss,
        takeProfit: input.takeProfit,
        setupId: input.setupId,
        status: 'open',
        marketType: 'FUTURES',
        leverage,
        marginType: 'CROSSED',
        liquidationPrice: liquidationPrice.toString(),
        accumulatedFunding: '0',
      });

      return { id: positionId, liquidationPrice };
    }),

  closePosition: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
        symbol: z.string(),
        positionId: z.string().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const turn = takeTurn();
      const wallet = await walletQueries.getByIdAndUser(input.walletId, ctx.user.id);
      if (!isPaperWallet(wallet)) {
        assertNotLiveSpot(wallet, wallet.marketType);
        assertFuturesWallet(wallet);
      }

      try {
        if (isPaperWallet(wallet) && input.positionId) {
          const [position] = await ctx.db
            .select()
            .from(positions)
            .where(
              and(
                eq(positions.id, input.positionId),
                eq(positions.userId, ctx.user.id),
                eq(positions.status, 'open')
              )
            )
            .limit(1);

          if (!position) {
            throw notFound('Position');
          }

          const dataService = getBinanceFuturesDataService();
          const markPriceData = await dataService.getMarkPrice(position.symbol);
          const exitPrice = markPriceData ? markPriceData.markPrice : parseFloat(position.currentPrice ?? position.entryPrice);

          const entryPrice = parseFloat(position.entryPrice);
          const quantity = parseFloat(position.entryQty);
          const posLeverage = position.leverage ?? 1;
          const accumulatedFunding = parseFloat(position.accumulatedFunding ?? '0');

          const { grossPnl, totalFees, netPnl, pnlPercent } = calculatePnl({
            entryPrice,
            exitPrice,
            quantity,
            side: position.side,
            marketType: 'FUTURES',
            leverage: posLeverage,
            accumulatedFunding,
          });

          await ctx.db
            .update(positions)
            .set({
              status: 'closed',
              closedAt: new Date(),
              updatedAt: new Date(),
              currentPrice: exitPrice.toString(),
              pnl: netPnl.toString(),
              pnlPercent: pnlPercent.toString(),
            })
            .where(eq(positions.id, input.positionId));

          const [paperExec] = await ctx.db
            .select()
            .from(tradeExecutions)
            .where(and(
              eq(tradeExecutions.walletId, input.walletId),
              eq(tradeExecutions.symbol, position.symbol),
              eq(tradeExecutions.status, 'open'),
              eq(tradeExecutions.marketType, 'FUTURES'),
            ))
            .limit(1);

          let walletSnapshot: { currentBalance: string; totalWalletBalance: string };
          if (paperExec) {
            const close = await closeExecutionAndBroadcast(paperExec, {
              exitPrice,
              exitReason: 'MANUAL_CLOSE',
              exitSource: 'MANUAL',
              pnl: netPnl + parseFloat(paperExec.partialClosePnl ?? '0'),
              pnlPercent,
              fees: totalFees,
            });
            const fallbackBalance = wallet.currentBalance ?? '0';
            walletSnapshot = {
              currentBalance: close.walletBalance?.currentBalance ?? fallbackBalance,
              totalWalletBalance:
                close.walletBalance?.totalWalletBalance
                ?? wallet.totalWalletBalance
                ?? fallbackBalance,
            };
          } else {
            const broadcast = await incrementWalletBalanceAndBroadcast(wallet.id, netPnl);
            const newBalance = broadcast?.currentBalance ?? wallet.currentBalance ?? '0';
            walletSnapshot = {
              currentBalance: newBalance,
              totalWalletBalance: broadcast?.totalWalletBalance ?? newBalance,
            };
          }

          logger.info({
            positionId: input.positionId,
            symbol: position.symbol,
            side: position.side,
            entryPrice,
            exitPrice,
            quantity,
            leverage: posLeverage,
            grossPnl: grossPnl.toFixed(4),
            fees: totalFees.toFixed(4),
            accumulatedFunding: accumulatedFunding.toFixed(4),
            netPnl: netPnl.toFixed(4),
            pnlPercent: pnlPercent.toFixed(2),
          }, 'Paper futures position closed with funding');

          const paperOpenExecutions = await ctx.db.select().from(tradeExecutions)
            .where(and(
              eq(tradeExecutions.walletId, input.walletId),
              eq(tradeExecutions.userId, ctx.user.id),
              eq(tradeExecutions.status, 'open'),
            ));

          return {
            success: true,
            positionId: input.positionId,
            pnl: netPnl,
            pnlPercent,
            accumulatedFunding,
            walletId: input.walletId,
            openExecutions: paperOpenExecutions,
            walletSnapshot,
          };
        }

        const { success, orderId, openExecutions, walletSnapshot } = await closeAfterAShortWait({ walletId: input.walletId, symbol: input.symbol, turn, run: async () => {
          const client = createBinanceFuturesClient(wallet);
          const position = await readPositionToClose({ symbol: input.symbol, read: () => getPosition(client, input.symbol) });

          const closed = position && await closeLivePosition({ wallet, client, symbol: input.symbol, position });
          if (!closed) {
            const gone = await closeTradesOfGonePosition({ wallet, client, symbol: input.symbol });
            if (!gone) throw notFound('Open position for this symbol');

            return {
              success: true,
              orderId: null,
              openExecutions: await listOpenExecutions(ctx, input.walletId),
              walletSnapshot: gone.walletSnapshot,
            };
          }

          const { outcome, order: result } = closed;

          logger.info({
            walletId: input.walletId,
            symbol: input.symbol,
            orderId: result.orderId,
            side: result.side,
            quantity: result.origQty,
            outcome,
          }, 'Futures position close finished');

          const walletSnapshot = await syncLiveWalletSnapshot(ctx, wallet, client);

          const openExecutions = await ctx.db.select().from(tradeExecutions)
            .where(and(
              eq(tradeExecutions.walletId, input.walletId),
              eq(tradeExecutions.userId, ctx.user.id),
              eq(tradeExecutions.status, 'open'),
            ));

          return { success: outcome !== 'REST_STILL_OPEN', orderId: result.orderId, openExecutions, walletSnapshot };
        } });

        return { success, orderId, walletId: input.walletId, openExecutions, walletSnapshot };
      } catch (error) {
        throw mapBinanceErrorToTRPC(error);
      }
    }),

  reversePosition: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
        symbol: z.string(),
        positionId: z.string().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const turn = takeTurn();
      const wallet = await walletQueries.getByIdAndUser(input.walletId, ctx.user.id);
      assertFuturesWallet(wallet);

      try {
        if (isPaperWallet(wallet)) {
          if (!input.positionId) throw badRequest('positionId is required for paper wallets');

          const dataService = getBinanceFuturesDataService();
          const markPriceData = await dataService.getMarkPrice(input.symbol);

          await ctx.db
            .update(orders)
            .set({ status: 'CANCELED', updateTime: Date.now() })
            .where(
              and(
                eq(orders.walletId, input.walletId),
                eq(orders.symbol, input.symbol),
                eq(orders.status, 'NEW')
              )
            );

          const reversed = await ctx.db.transaction(async (tx) => {
            const [position] = await tx
              .select()
              .from(positions)
              .where(
                and(
                  eq(positions.id, input.positionId!),
                  eq(positions.userId, ctx.user.id),
                  eq(positions.status, 'open')
                )
              )
              .for('update')
              .limit(1);

            if (!position) throw notFound('Position');

            const exitPrice = markPriceData ? markPriceData.markPrice : parseFloat(position.currentPrice ?? position.entryPrice);
            const entryPrice = parseFloat(position.entryPrice);
            const quantity = parseFloat(position.entryQty);
            const posLeverage = position.leverage ?? 1;
            const accumulatedFunding = parseFloat(position.accumulatedFunding ?? '0');

            const { netPnl, pnlPercent } = calculatePnl({
              entryPrice,
              exitPrice,
              quantity,
              side: position.side,
              marketType: 'FUTURES',
              leverage: posLeverage,
              accumulatedFunding,
            });

            await tx
              .update(positions)
              .set({
                status: 'closed',
                closedAt: new Date(),
                updatedAt: new Date(),
                currentPrice: exitPrice.toString(),
                pnl: netPnl.toString(),
                pnlPercent: pnlPercent.toString(),
              })
              .where(eq(positions.id, input.positionId!));

            const newSide = position.side === 'LONG' ? 'SHORT' : 'LONG';
            const newPositionId = generateEntityId();
            const newLiquidationPrice = calculateLiquidationPrice({
              entryPrice: exitPrice,
              quantity: parseFloat(position.entryQty),
              leverage: posLeverage,
              side: newSide,
            });

            await tx.insert(positions).values({
              id: newPositionId,
              userId: ctx.user.id,
              walletId: input.walletId,
              symbol: position.symbol,
              side: newSide,
              entryPrice: exitPrice.toString(),
              entryQty: position.entryQty,
              currentPrice: exitPrice.toString(),
              status: 'open',
              marketType: 'FUTURES',
              leverage: posLeverage,
              marginType: position.marginType,
              liquidationPrice: newLiquidationPrice.toString(),
              accumulatedFunding: '0',
            });

            const currentBalance = parseFloat(wallet.currentBalance ?? '0');
            const newBalance = currentBalance + netPnl;
            const newBalanceStr = newBalance.toString();
            await tx
              .update(wallets)
              .set({ currentBalance: newBalanceStr, totalWalletBalance: newBalanceStr, updatedAt: new Date() })
              .where(eq(wallets.id, wallet.id));

            return {
              newPositionId,
              newSide,
              netPnl,
              symbol: position.symbol,
              oldSide: position.side,
              exitPrice,
              walletSnapshot: { currentBalance: newBalanceStr, totalWalletBalance: newBalanceStr },
            };
          });

          logger.info({
            positionId: input.positionId,
            newPositionId: reversed.newPositionId,
            symbol: reversed.symbol,
            oldSide: reversed.oldSide,
            newSide: reversed.newSide,
            exitPrice: reversed.exitPrice,
            closedPnl: reversed.netPnl.toFixed(4),
          }, 'Paper futures position reversed');

          const paperOpenExecutions = await ctx.db.select().from(tradeExecutions)
            .where(and(
              eq(tradeExecutions.walletId, input.walletId),
              eq(tradeExecutions.userId, ctx.user.id),
              eq(tradeExecutions.status, 'open'),
            ));

          return {
            success: true,
            closedPnl: reversed.netPnl,
            newPositionId: reversed.newPositionId,
            newSide: reversed.newSide,
            walletId: input.walletId,
            openExecutions: paperOpenExecutions,
            walletSnapshot: reversed.walletSnapshot,
          };
        }

        const lockKey = `${input.walletId}:${input.symbol}`;
        if (liveReverseInFlight.has(lockKey)) {
          throw conflict('A reverse for this position is already in progress');
        }
        liveReverseInFlight.add(lockKey);

        try {
          const reversed = await withWriteLock(input.walletId, input.symbol, async () => {
          const client = createBinanceFuturesClient(wallet);
          const position = await getPosition(client, input.symbol);

          if (!position) throw notFound('Open position for this symbol');

          const symbolFilters = await getMinNotionalFilterService().getSymbolFilters('FUTURES');
          const stepSize = symbolFilters.get(input.symbol)?.stepSize?.toString();

          const positionAmt = parseFloat(position.positionAmt);
          const quantity = Math.abs(positionAmt);
          const flipSide = positionAmt > 0 ? 'SELL' : 'BUY';
          const formattedQty = formatQuantityForBinance(quantity, stepSize);

          const closeResult = await submitFuturesOrder(client, {
            symbol: input.symbol,
            side: flipSide,
            type: 'MARKET',
            quantity: formattedQty,
            reduceOnly: true,
          });

          const executedQuantity = await readFinalExecutedQuantity({ client, symbol: input.symbol, order: closeResult });
          if (executedQuantity === null) {
            throw internalServerError('The close could not be confirmed, so the position was not reversed.');
          }
          if (executedQuantity < parseFloat(formattedQty)) {
            await syncLiveWalletSnapshot(ctx, wallet, client);
            throw internalServerError(`Only ${executedQuantity} of ${formattedQty} was closed, so the position was not reversed.`);
          }

          let openResult;
          try {
            await cancelOpenOrdersOfTheApp(client, input.symbol);
            if (!(await isSymbolFlatOnExchange(client, input.symbol))) {
              throw new Error('The symbol still has a position on the exchange');
            }
            refuseEntryPassedByAClose({ walletId: input.walletId, symbol: input.symbol, turn });
            openResult = await submitFuturesOrder(client, {
              symbol: input.symbol,
              side: flipSide,
              type: 'MARKET',
              quantity: formattedQty,
            });
          } catch (openError) {
            const reason = serializeError(openError);
            await syncLiveWalletSnapshot(ctx, wallet, client);
            logger.error({
              walletId: input.walletId,
              symbol: input.symbol,
              closeOrderId: closeResult.orderId,
              error: reason,
            }, 'Reverse: close filled but reopen failed');
            if (openError instanceof SubmitOutcomeUnreadError) throw internalServerError(NEW_SIDE_MAY_BE_OPEN, openError);
            throw internalServerError(
              `Position closed (orderId ${closeResult.orderId}) but reopen failed: ${reason}`,
            );
          }

          logger.info({
            walletId: input.walletId,
            symbol: input.symbol,
            closeOrderId: closeResult.orderId,
            openOrderId: openResult.orderId,
            newSide: positionAmt > 0 ? 'SHORT' : 'LONG',
            quantity: formattedQty,
          }, 'Position reversed: close → cancel app orders → open');

          const [walletSnapshot] = await Promise.all([
            syncLiveWalletSnapshot(ctx, wallet, client),
            positionSyncService.adoptPositionOf({ wallet, symbol: input.symbol }),
          ]);

          const openExecutions = await ctx.db.select().from(tradeExecutions)
            .where(and(
              eq(tradeExecutions.walletId, input.walletId),
              eq(tradeExecutions.userId, ctx.user.id),
              eq(tradeExecutions.status, 'open'),
            ));

          return {
            success: true,
            closeOrderId: closeResult.orderId,
            openOrderId: openResult.orderId,
            newSide: positionAmt > 0 ? 'SHORT' : 'LONG',
            walletId: input.walletId,
            openExecutions,
            walletSnapshot,
          };
          });
          return { ...reversed };
        } finally {
          liveReverseInFlight.delete(lockKey);
        }
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        throw mapBinanceErrorToTRPC(error);
      }
    }),

  closePositionAndCancelOrders: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
        symbol: z.string(),
        positionId: z.string().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const turn = takeTurn();
      const wallet = await walletQueries.getByIdAndUser(input.walletId, ctx.user.id);
      if (!isPaperWallet(wallet)) {
        assertNotLiveSpot(wallet, wallet.marketType);
        assertFuturesWallet(wallet);
      }

      try {
        if (isPaperWallet(wallet) && input.positionId) {
          await ctx.db
            .update(orders)
            .set({ status: 'CANCELED', updateTime: Date.now() })
            .where(
              and(
                eq(orders.walletId, input.walletId),
                eq(orders.symbol, input.symbol),
                eq(orders.status, 'NEW')
              )
            );

          const [position] = await ctx.db
            .select()
            .from(positions)
            .where(
              and(
                eq(positions.id, input.positionId),
                eq(positions.userId, ctx.user.id),
                eq(positions.status, 'open')
              )
            )
            .limit(1);

          if (!position) throw notFound('Position');

          const dataService = getBinanceFuturesDataService();
          const markPriceData = await dataService.getMarkPrice(position.symbol);
          const exitPrice = markPriceData ? markPriceData.markPrice : parseFloat(position.currentPrice ?? position.entryPrice);

          const entryPrice = parseFloat(position.entryPrice);
          const quantity = parseFloat(position.entryQty);
          const posLeverage = position.leverage ?? 1;
          const accumulatedFunding = parseFloat(position.accumulatedFunding ?? '0');

          const { netPnl, pnlPercent } = calculatePnl({
            entryPrice,
            exitPrice,
            quantity,
            side: position.side,
            marketType: 'FUTURES',
            leverage: posLeverage,
            accumulatedFunding,
          });

          const walletSnapshot = await ctx.db.transaction(async (tx) => {
            await tx
              .update(positions)
              .set({
                status: 'closed',
                closedAt: new Date(),
                updatedAt: new Date(),
                currentPrice: exitPrice.toString(),
                pnl: netPnl.toString(),
                pnlPercent: pnlPercent.toString(),
              })
              .where(eq(positions.id, input.positionId!));

            const currentBalance = parseFloat(wallet.currentBalance ?? '0');
            const newBalance = (currentBalance + netPnl).toString();
            await tx
              .update(wallets)
              .set({ currentBalance: newBalance, totalWalletBalance: newBalance, updatedAt: new Date() })
              .where(eq(wallets.id, wallet.id));

            return { currentBalance: newBalance, totalWalletBalance: newBalance };
          });

          logger.info({ positionId: input.positionId, symbol: input.symbol, netPnl: netPnl.toFixed(4) }, 'Paper position closed and orders cancelled');

          const paperOpenExecutions = await ctx.db.select().from(tradeExecutions)
            .where(and(
              eq(tradeExecutions.walletId, input.walletId),
              eq(tradeExecutions.userId, ctx.user.id),
              eq(tradeExecutions.status, 'open'),
            ));

          return { success: true, pnl: netPnl, pnlPercent, walletId: input.walletId, openExecutions: paperOpenExecutions, walletSnapshot };
        }

        const { success, orderId, openExecutions, walletSnapshot } = await closeAfterAShortWait({ walletId: input.walletId, symbol: input.symbol, turn, run: async () => {
          const client = createBinanceFuturesClient(wallet);
          const symbolOrders = { apiClient: client, walletId: input.walletId, symbol: input.symbol };
          const [position, ordersBeforeTheClose] = await Promise.all([
            readPositionToClose({ symbol: input.symbol, read: () => getPosition(client, input.symbol) }),
            readOrdersToCancelAfterClose(symbolOrders),
          ]);

          const closed = position && await closeLivePosition({ wallet, client, symbol: input.symbol, position });
          if (!closed) {
            const gone = await closeTradesOfGonePosition({ wallet, client, symbol: input.symbol });
            if (!gone) throw notFound('Open position for this symbol');

            await cancelOrdersAfterClose({ ...symbolOrders, ...ordersBeforeTheClose, isCloseConfirmed: true });

            return {
              success: true,
              orderId: null,
              openExecutions: await listOpenExecutions(ctx, input.walletId),
              walletSnapshot: gone.walletSnapshot,
            };
          }

          const { outcome, order: result } = closed;
          if (outcome !== 'REST_STILL_OPEN') {
            await cancelOrdersAfterClose({ ...symbolOrders, ...ordersBeforeTheClose, isCloseConfirmed: outcome === 'REST_ALREADY_GONE' });
          }

          logger.info({
            walletId: input.walletId,
            symbol: input.symbol,
            orderId: result.orderId,
            outcome,
          }, 'Position close and cancel of its orders finished');

          const walletSnapshot = await syncLiveWalletSnapshot(ctx, wallet, client);

          const openExecutions = await ctx.db.select().from(tradeExecutions)
            .where(and(
              eq(tradeExecutions.walletId, input.walletId),
              eq(tradeExecutions.userId, ctx.user.id),
              eq(tradeExecutions.status, 'open'),
            ));

          return { success: outcome !== 'REST_STILL_OPEN', orderId: result.orderId, openExecutions, walletSnapshot };
        } });

        return { success, orderId, walletId: input.walletId, openExecutions, walletSnapshot };
      } catch (error) {
        throw mapBinanceErrorToTRPC(error);
      }
    }),
});
