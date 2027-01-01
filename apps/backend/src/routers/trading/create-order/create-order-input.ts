import { PROTECTION_MODES } from '@marketmind/types';
import { z } from 'zod';

const MIN_PERCENT = 0.01;

export const createOrderInput = z
  .object({
    walletId: z.string(),
    symbol: z.string(),
    side: z.enum(['BUY', 'SELL']),
    type: z.enum([
      'LIMIT',
      'MARKET',
      'STOP_LOSS',
      'STOP_LOSS_LIMIT',
      'TAKE_PROFIT',
      'TAKE_PROFIT_LIMIT',
      'STOP_MARKET',
      'TAKE_PROFIT_MARKET',
    ]),
    quantity: z.string().optional(),
    percent: z.number().min(MIN_PERCENT).max(100).optional(),
    referencePrice: z.number().positive().optional(),
    price: z.string().optional(),
    stopPrice: z.string().optional(),
    setupId: z.string().optional(),
    setupType: z.string().optional(),
    marketType: z.enum(['SPOT', 'FUTURES']).default('FUTURES'),
    reduceOnly: z.boolean().optional(),
    stopLoss: z.string().optional(),
    takeProfit: z.string().optional(),
    protectionMode: z.enum(PROTECTION_MODES).default('OCO'),
  })
  .refine(
    (order) => (order.quantity !== undefined) !== (order.percent !== undefined),
    { error: 'Exactly one of quantity or percent must be provided' },
  );

export type RequestedOrder = z.infer<typeof createOrderInput>;

export type OrderWithQuantity = RequestedOrder & { quantity: string };
