import { z } from 'zod';

export const openPositionInput = z.object({
  walletId: z.string(),
  symbol: z.string(),
  side: z.enum(['LONG', 'SHORT']),
  entryPrice: z.string(),
  entryQty: z.string(),
  stopLoss: z.string().optional(),
  takeProfit: z.string().optional(),
  setupId: z.string().optional(),
});
