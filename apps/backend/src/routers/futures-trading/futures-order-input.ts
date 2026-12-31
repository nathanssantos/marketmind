import { z } from 'zod';
import { LEVERAGE_LIMITS } from '../../constants/leverage';

export const futuresOrderInput = z.object({
  walletId: z.string(),
  symbol: z.string(),
  side: z.enum(['BUY', 'SELL']),
  type: z.enum(['MARKET', 'LIMIT', 'STOP', 'STOP_MARKET', 'TAKE_PROFIT', 'TAKE_PROFIT_MARKET']),
  quantity: z.string(),
  price: z.string().optional(),
  stopPrice: z.string().optional(),
  reduceOnly: z.boolean().optional(),
  setupId: z.string().optional(),
  setupType: z.string().optional(),
  leverage: z.number().min(LEVERAGE_LIMITS.MIN).max(LEVERAGE_LIMITS.MAX).optional(),
  marginType: z.enum(['ISOLATED', 'CROSSED']).optional(),
  stopLoss: z.string().optional(),
  takeProfit: z.string().optional(),
});

export type FuturesOrderToPlace = z.infer<typeof futuresOrderInput>;
