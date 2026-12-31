import { z } from 'zod';
import { getDailyCandles } from '../services/klines/daily-candle';
import { publicProcedure, router } from '../trpc';
import { marketTypeSchema } from './kline/shared';

const MAX_SYMBOLS_PER_BATCH = 200;

export const tickerRouter = router({
  getDailyBatch: publicProcedure
    .input(
      z.object({
        symbols: z.array(z.string().min(1)).max(MAX_SYMBOLS_PER_BATCH),
        marketType: marketTypeSchema,
      }),
    )
    .query(async ({ input }) => {
      if (input.symbols.length === 0) return [];
      const upperSymbols = input.symbols.map((s) => s.toUpperCase());
      const candles = await getDailyCandles(upperSymbols, input.marketType);
      return upperSymbols.flatMap((symbol) => {
        const c = candles.get(symbol);
        return c
          ? [{ symbol: c.symbol, dailyOpen: c.open, lastPrice: c.close, openTime: c.openTime }]
          : [];
      });
    }),
});
