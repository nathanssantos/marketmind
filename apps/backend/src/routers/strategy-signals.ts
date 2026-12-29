import { STRATEGY_SIGNAL_INTERVALS } from '@marketmind/types';
import { z } from 'zod';
import { getStrategySignals, listSignalCatalog } from '../services/strategy-signals';
import { protectedProcedure, router } from '../trpc';

const listInputSchema = z.object({
  symbol: z.string().regex(/^[A-Z0-9]+$/),
  interval: z.enum(STRATEGY_SIGNAL_INTERVALS),
  marketType: z.enum(['SPOT', 'FUTURES']),
  strategyIds: z.array(z.string()),
});

export const strategySignalsRouter = router({
  catalog: protectedProcedure.query(() => listSignalCatalog()),
  list: protectedProcedure.input(listInputSchema).query(({ input }) => getStrategySignals(input)),
});
