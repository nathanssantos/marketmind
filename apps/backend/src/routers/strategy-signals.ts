import { z } from 'zod';
import { getStrategySignals, listSignalCatalog, SIGNAL_INTERVALS } from '../services/strategy-signals';
import { protectedProcedure, router } from '../trpc';

const listInputSchema = z.object({
  symbol: z.string().regex(/^[A-Z0-9]+$/),
  interval: z.enum(SIGNAL_INTERVALS),
  marketType: z.enum(['SPOT', 'FUTURES']),
  strategyIds: z.array(z.string()),
});

export const strategySignalsRouter = router({
  catalog: protectedProcedure.query(() => listSignalCatalog()),
  list: protectedProcedure.input(listInputSchema).query(({ input }) => getStrategySignals(input)),
});
