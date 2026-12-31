import type { ProtectionUpdateLeg } from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { DatabaseType } from '../../db/client';
import { tradeExecutions, type TradeExecution, type Wallet } from '../../db/schema';
import { isPaperWallet } from '../../services/binance/binance-client';
import { walletQueries } from '../../services/database/walletQueries';
import { logger } from '../../logging/logger';
import { getMinNotionalFilterService } from '../../services/auto-trading/min-notional-filter';
import { formatPriceForBinance } from '../../utils/formatters';
import { moveWaitingSpotEntry } from '../../services/spot/waiting-spot-orders';
import { withProtectionTurn } from '../../services/protection/protection-turn';
import { listOpenExecutions } from '../../services/executions/open-executions';
import { moveLiveEntry } from '../../services/trading/move-live-entry';
import { moveLegByHand, readChangeableExecution, type MovedLeg } from '../../services/trading/move-protection-by-hand';
import { orderStepsOf } from '../../services/trading/order-steps';
import { removeProtectionLeg } from '../../services/trading/remove-protection-leg';
import { linkedOrderOf } from '../../services/user-stream/placed-protection-leg';
import { finishPendingLinkWrite } from '../../services/user-stream/protection-link-write';
import { protectedProcedure, router } from '../../trpc';
import { serializeError } from '../../utils/errors';
import { badRequest, internalServerError, notFound, protectionUpdateRefused } from '../../utils/trpc-errors';
import { isLiveBinanceSpotWallet } from '../../services/wallets/wallet-snapshot';
import { assertNotLiveSpot } from '../../utils/trading-validation';

const RESIZED_ORDERS_NOT_SAVED = 'The new stop loss and take profit could not be saved yet. Nothing was changed. Try again in a moment.';

const finishPendingLinkWriteOrRefuse = async (executionId: string): Promise<void> => {
  try {
    await finishPendingLinkWrite(executionId);
  } catch (error) {
    logger.error({ executionId, error: serializeError(error) }, 'SL/TP change refused, the ids of the resized orders are not written yet');
    throw internalServerError(RESIZED_ORDERS_NOT_SAVED);
  }
};

const refuseTradeOfAnotherWallet = async (
  db: Pick<DatabaseType, 'select'>,
  { id, userId, walletId }: Pick<TradeExecution, 'id' | 'userId' | 'walletId'>,
): Promise<void> => {
  const [executionOfWallet] = await db
    .select({ id: tradeExecutions.id })
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.id, id), eq(tradeExecutions.userId, userId), eq(tradeExecutions.walletId, walletId)))
    .limit(1);
  if (!executionOfWallet) throw notFound('Trade execution');
};

interface RefusedLeg {
  leg: ProtectionUpdateLeg;
  error: unknown;
}

type MovedLegs = Partial<Record<ProtectionUpdateLeg, MovedLeg>>;

const moveLegs = async (
  own: { executionId: string; userId: string; wallet: Wallet },
  prices: Partial<Record<ProtectionUpdateLeg, number>>,
): Promise<{ moved: MovedLegs; refusedLegs: RefusedLeg[] }> => {
  const refusedLegs: RefusedLeg[] = [];
  const moved: MovedLegs = {};
  for (const leg of ['stopLoss', 'takeProfit'] as const) {
    const price = prices[leg];
    if (price === undefined) continue;
    try {
      moved[leg] = await moveLegByHand({ ...own, field: leg, price });
    } catch (error) {
      refusedLegs.push({ leg, error });
    }
  }
  return { moved, refusedLegs };
};

const refuseWhenALegWasRefused = (executionId: string, moved: MovedLegs, refusedLegs: RefusedLeg[]): void => {
  const [firstRefusal] = refusedLegs;
  if (!firstRefusal) return;

  const refused = refusedLegs.map(({ leg, error }) => ({ leg, reason: serializeError(error) }));
  for (const { leg, reason } of refused) {
    logger.error({ executionId, leg, error: reason }, 'Failed to update a SL/TP order on Binance');
  }

  throw protectionUpdateRefused(
    firstRefusal.error instanceof Error ? firstRefusal.error.message : 'Failed to update orders on Binance',
    {
      refused,
      changed: [
        ...(moved.stopLoss ? [{ leg: 'stopLoss' as const, price: moved.stopLoss.price }] : []),
        ...(moved.takeProfit ? [{ leg: 'takeProfit' as const, price: moved.takeProfit.price }] : []),
      ],
    },
    firstRefusal.error,
  );
};

export const executionUpdatesRouter = router({
  updateTradeExecutionSLTP: protectedProcedure
    .input(
      z.object({
        id: z.string(),
        walletId: z.string().optional(),
        stopLoss: z.number().optional(),
        takeProfit: z.number().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      if (input.stopLoss === undefined && input.takeProfit === undefined) {
        throw badRequest('At least one of stopLoss or takeProfit must be provided');
      }
      return withProtectionTurn(input.id, async () => {
        if (input.walletId !== undefined) await refuseTradeOfAnotherWallet(ctx.db, { id: input.id, userId: ctx.user.id, walletId: input.walletId });
        await finishPendingLinkWriteOrRefuse(input.id);

        const own = { executionId: input.id, userId: ctx.user.id };
        const execution = await readChangeableExecution(own);
        const wallet = await walletQueries.getById(execution.walletId);
        if (!isLiveBinanceSpotWallet(wallet)) assertNotLiveSpot(wallet, execution.marketType);
        const isFutures = execution.marketType === 'FUTURES';
        const { moved, refusedLegs } = await moveLegs({ ...own, wallet }, input);
        refuseWhenALegWasRefused(execution.id, moved, refusedLegs);

        const stopLossOrder = moved.stopLoss ?? linkedOrderOf(execution, 'stopLoss');
        const takeProfitOrder = moved.takeProfit ?? linkedOrderOf(execution, 'takeProfit');
        const stopLossOrderId = isFutures ? stopLossOrder.algoId : stopLossOrder.orderId;
        const takeProfitOrderId = isFutures ? takeProfitOrder.algoId : takeProfitOrder.orderId;

        logger.trace({
          executionId: execution.id,
          symbol: execution.symbol,
          stopLoss: input.stopLoss,
          takeProfit: input.takeProfit,
          isLive: !isPaperWallet(wallet),
          isFutures,
          stopLossOrderId,
          takeProfitOrderId,
        }, 'Updated trade execution SL/TP');

        const openExecutionsAfterUpdate = await listOpenExecutions(ctx.db, { walletId: execution.walletId, userId: ctx.user.id });

        return {
          success: true,
          stopLoss: moved.stopLoss?.price,
          takeProfit: moved.takeProfit?.price,
          stopLossOrderId,
          takeProfitOrderId,
          walletId: execution.walletId,
          openExecutions: openExecutionsAfterUpdate,
        };
      });
    }),

  updatePendingEntry: protectedProcedure
    .input(
      z.object({
        id: z.string(),
        newPrice: z.number(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const [execution] = await ctx.db
        .select()
        .from(tradeExecutions)
        .where(
          and(
            eq(tradeExecutions.id, input.id),
            eq(tradeExecutions.userId, ctx.user.id),
            eq(tradeExecutions.status, 'pending')
          )
        )
        .limit(1);

      if (!execution) throw notFound('Pending trade execution');

      const wallet = await walletQueries.getById(execution.walletId);
      const marketType = execution.marketType ?? 'FUTURES';
      if (isLiveBinanceSpotWallet(wallet)) {
        const { oldOrderId, newOrderId, newPrice, quantity } = await moveWaitingSpotEntry({ wallet, executionId: execution.id, symbol: execution.symbol, newPrice: input.newPrice });
        return { success: true, oldOrderId, newOrderId, symbol: execution.symbol, newPrice, newQty: quantity };
      }
      assertNotLiveSpot(wallet, marketType);

      const symbolFiltersMap = await getMinNotionalFilterService().getSymbolFilters(marketType);
      const { tickSize } = orderStepsOf(symbolFiltersMap.get(execution.symbol));
      const formattedPrice = formatPriceForBinance(input.newPrice, tickSize);

      if (isPaperWallet(wallet)) {
        await ctx.db
          .update(tradeExecutions)
          .set({ entryPrice: formattedPrice, limitEntryPrice: formattedPrice, updatedAt: new Date() })
          .where(eq(tradeExecutions.id, input.id));
        return {
          success: true,
          oldOrderId: null,
          newOrderId: null,
          symbol: execution.symbol,
          newPrice: formattedPrice,
          newQty: execution.quantity,
        };
      }

      const { oldOrderId, newOrderId, quantity } = await moveLiveEntry({
        wallet,
        executionId: execution.id,
        symbol: execution.symbol,
        newPrice: formattedPrice,
      });
      return {
        success: true,
        oldOrderId,
        newOrderId,
        symbol: execution.symbol,
        newPrice: formattedPrice,
        newQty: quantity,
      };
    }),

  cancelIndividualProtectionOrder: protectedProcedure
    .input(
      z.object({
        executionIds: z.array(z.string()),
        type: z.enum(['stopLoss', 'takeProfit']),
      })
    )
    .mutation(async ({ input, ctx }) => {
      for (const executionId of input.executionIds) await finishPendingLinkWriteOrRefuse(executionId);

      const results: { executionId: string; success: boolean; error?: string }[] = [];
      let resolvedWalletId: string | null = null;

      for (const executionId of input.executionIds) {
        try {
          const removal = await removeProtectionLeg({ executionId, userId: ctx.user.id, field: input.type });
          resolvedWalletId ??= removal.walletId;
          results.push(removal.removed ? { executionId, success: true } : { executionId, success: false, error: removal.reason });
        } catch (error) {
          logger.error({ executionId, type: input.type, error: serializeError(error) }, 'Error cancelling protection order');
          results.push({ executionId, success: false, error: serializeError(error) });
        }
      }

      const openExecutions = resolvedWalletId
        ? await listOpenExecutions(ctx.db, { walletId: resolvedWalletId, userId: ctx.user.id })
        : undefined;

      return { results, walletId: resolvedWalletId, openExecutions };
    }),
});
