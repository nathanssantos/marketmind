import { z } from 'zod';
import { preconditionFailed } from '../../utils/trpc-errors';
import { binanceApiCache, guardBinanceCall } from '../../services/binance/binance-api-cache';
import { mapBinanceErrorToTRPC } from '../../services/binance/binance-error-handler';
import {
  createBinanceFuturesClient,
  getConfiguredLeverage,
  getSymbolLeverageBrackets,
  isPaperWallet,
  LeverageUnavailableError,
  setLeverage,
  setMarginType,
} from '../../services/binance/binance-futures-client';
import { getCustomSymbolService } from '../../services/custom-symbols/custom-symbol-service';
import { walletQueries } from '../../services/database/walletQueries';
import { protectedProcedure, router } from '../../trpc';
import { assertFuturesWallet } from '../../utils/trading-validation';

const isCustomSymbol = (symbol: string | undefined): boolean =>
  symbol ? (getCustomSymbolService()?.isCustomSymbolSync(symbol) ?? false) : false;

export const accountConfigRouter = router({
  setLeverage: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
        symbol: z.string(),
        leverage: z.number().min(1).max(125),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const wallet = await walletQueries.getByIdAndUser(input.walletId, ctx.user.id);
      if (!isPaperWallet(wallet)) assertFuturesWallet(wallet);

      if (isPaperWallet(wallet)) {
        return { leverage: input.leverage, maxNotionalValue: '0', symbol: input.symbol };
      }

      try {
        const client = createBinanceFuturesClient(wallet);

        const positionsV3 = await guardBinanceCall(() => client.getPositionsV3({ symbol: input.symbol }));
        const hasOpenPosition = positionsV3.some(
          (p) => p.symbol === input.symbol && Math.abs(parseFloat(String(p.positionAmt))) > 0
        );
        if (hasOpenPosition) {
          throw preconditionFailed(
            `Cannot change leverage while ${input.symbol} has an open position. Close the position first.`,
          );
        }

        const result = await setLeverage(client, input.symbol, input.leverage);
        binanceApiCache.invalidate('SYMBOL_LEVERAGE', input.walletId, input.symbol);
        return result;
      } catch (error) {
        throw mapBinanceErrorToTRPC(error);
      }
    }),

  setMarginType: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
        symbol: z.string(),
        marginType: z.enum(['ISOLATED', 'CROSSED']),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const wallet = await walletQueries.getByIdAndUser(input.walletId, ctx.user.id);
      if (!isPaperWallet(wallet)) assertFuturesWallet(wallet);

      if (isPaperWallet(wallet)) {
        return { success: true, marginType: input.marginType };
      }

      try {
        const client = createBinanceFuturesClient(wallet);
        await setMarginType(client, input.symbol, input.marginType);
        return { success: true, marginType: input.marginType };
      } catch (error) {
        throw mapBinanceErrorToTRPC(error);
      }
    }),

  getSymbolLeverage: protectedProcedure
    .input(z.object({ walletId: z.string(), symbol: z.string() }))
    .query(async ({ input, ctx }) => {
      // Custom symbols (POLITIFI etc.) aren't tradeable — Binance has no
      // leverage record for them and a real call returns -1121 "Invalid
      // symbol". Mirror the paper-wallet short-circuit so the renderer's
      // standing leverage query doesn't repeatedly hit the exchange.
      if (isCustomSymbol(input.symbol)) return { leverage: 1 };
      const wallet = await walletQueries.getByIdAndUser(input.walletId, ctx.user.id);
      if (isPaperWallet(wallet)) return { leverage: 1 };

      // Cache only on positive (>0) results — never poison the cache
      // with a fallback / loading-state value that could be served to
      // the order-sizing path.
      const cached = binanceApiCache.get<{ leverage: number }>('SYMBOL_LEVERAGE', input.walletId, input.symbol);
      if (cached && cached.leverage > 0) return cached;

      try {
        const client = createBinanceFuturesClient(wallet);
        const leverage = await getConfiguredLeverage(client, input.symbol);
        // getConfiguredLeverage now throws LeverageUnavailableError when
        // it can't determine the value — so a returned `leverage` here
        // is always genuine. Safe to cache.
        const result = { leverage };
        binanceApiCache.set('SYMBOL_LEVERAGE', input.walletId, result, input.symbol);
        return result;
      } catch (error) {
        if (error instanceof LeverageUnavailableError) {
          throw preconditionFailed(error.message, error);
        }
        throw mapBinanceErrorToTRPC(error);
      }
    }),

  getLeverageBrackets: protectedProcedure
    .input(
      z.object({
        walletId: z.string(),
        symbol: z.string(),
      })
    )
    .query(async ({ input, ctx }) => {
      // Custom symbols aren't tradeable — return the paper-wallet synthetic
      // bracket so callers expecting an array don't crash.
      if (isCustomSymbol(input.symbol)) {
        return [
          { bracket: 1, initialLeverage: 1, notionalCap: 0, notionalFloor: 0, maintMarginRatio: 0, cum: 0 },
        ];
      }
      const wallet = await walletQueries.getByIdAndUser(input.walletId, ctx.user.id);

      if (isPaperWallet(wallet)) {
        return [
          { bracket: 1, initialLeverage: 125, notionalCap: 50000, notionalFloor: 0, maintMarginRatio: 0.004, cum: 0 },
          { bracket: 2, initialLeverage: 100, notionalCap: 250000, notionalFloor: 50000, maintMarginRatio: 0.005, cum: 50 },
          { bracket: 3, initialLeverage: 50, notionalCap: 1000000, notionalFloor: 250000, maintMarginRatio: 0.01, cum: 1300 },
        ];
      }

      try {
        const client = createBinanceFuturesClient(wallet);
        return await getSymbolLeverageBrackets(client, input.symbol);
      } catch (error) {
        throw mapBinanceErrorToTRPC(error);
      }
    }),
});
