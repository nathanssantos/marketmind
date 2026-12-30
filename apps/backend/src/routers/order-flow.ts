import { z } from 'zod';
import { orderFlowService } from '../services/order-flow/order-flow-service';
import { protectedProcedure, router } from '../trpc';

export const orderFlowRouter = router({
  getVolumeProfile: protectedProcedure
    .input(z.object({ symbol: z.string() }))
    .query(({ input }) => orderFlowService.getVolumeProfile(input.symbol)),
});
