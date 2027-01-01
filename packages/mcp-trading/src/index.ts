#!/usr/bin/env node
import { defineTool, serveTools } from '@marketmind/agent-kit';
import { z } from 'zod';
import { audited, trpc, type WalletCall } from './audit.js';

const DEFAULT_ORDERS = 50;
const DEFAULT_EXECUTIONS = 100;
const MOST_ROWS = 500;
const SMALLEST_PERCENT = 0.01;

const ORDER_TYPES = [
  'LIMIT',
  'MARKET',
  'STOP_LOSS',
  'STOP_LOSS_LIMIT',
  'TAKE_PROFIT',
  'TAKE_PROFIT_LIMIT',
  'STOP_MARKET',
  'TAKE_PROFIT_MARKET',
] as const;

const walletId = z.string().describe('The wallet to use.');
const marketType = z.enum(['SPOT', 'FUTURES']).default('FUTURES');
const idempotencyKey = z.string().optional().describe('Repeated keys are written only once to the audit trail. The action itself still runs again.');

const paperOnly = (description: string): string =>
  `${description} Paper wallets only, and only with agent trading enabled for the wallet in Settings → Security.`;

const assertPaperWallet = async (id: string, tool: string): Promise<void> => {
  const wallet = (await trpc.query('wallet.getById', { id })) as { name?: string; walletType?: string };
  if (wallet.walletType === 'paper') return;
  throw new Error(`${tool} only works on paper wallets. Wallet "${wallet.name ?? id}" is "${wallet.walletType ?? 'unknown'}".`);
};

const writeOnPaper = async (tool: string, input: WalletCall, run: () => Promise<unknown>): Promise<unknown> => {
  await trpc.mutate('mcp.assertWriteAllowed', { walletId: input.walletId, tool });
  await assertPaperWallet(input.walletId, tool);
  return audited(tool, input, run);
};

const tools = [
  defineTool({
    name: 'trading.list_orders',
    description: 'List orders of a wallet: the open ones on futures, open and past ones on spot. Read-only.',
    input: {
      walletId,
      marketType,
      symbol: z.string().optional().describe('e.g. BTCUSDT'),
      limit: z.number().int().min(1).max(MOST_ROWS).default(DEFAULT_ORDERS),
    },
    run: (input) =>
      audited('trading.list_orders', input, () =>
        trpc.query(input.marketType === 'FUTURES' ? 'futuresTrading.getOpenOrders' : 'trading.getOrders', input),
      ),
  }),
  defineTool({
    name: 'trading.list_positions',
    description: 'List open futures positions for a wallet. Read-only.',
    input: { walletId },
    run: (input) =>
      audited('trading.list_positions', input, () => trpc.query('futuresTrading.getPositions', input)),
  }),
  defineTool({
    name: 'trading.list_executions',
    description: 'List the trades of a wallet, open and closed. Read-only.',
    input: {
      walletId,
      symbol: z.string().optional(),
      status: z.enum(['open', 'closed', 'pending', 'cancelled']).optional(),
      limit: z.number().int().min(1).max(MOST_ROWS).default(DEFAULT_EXECUTIONS),
    },
    run: (input) =>
      audited('trading.list_executions', input, () => trpc.query('trading.getTradeExecutions', input)),
  }),
  defineTool({
    name: 'trading.get_wallet_status',
    description: 'Wallet metadata + balances. Read-only.',
    input: { walletId },
    run: (input) =>
      audited('trading.get_wallet_status', input, () => trpc.query('wallet.getById', { id: input.walletId })),
  }),
  defineTool({
    name: 'trading.place_order',
    description: paperOnly('Place an order.'),
    input: {
      walletId,
      idempotencyKey,
      symbol: z.string().describe('e.g. BTCUSDT'),
      side: z.enum(['BUY', 'SELL']),
      type: z.enum(ORDER_TYPES),
      quantity: z.string().optional().describe('Base asset quantity. Provide either quantity or percent.'),
      percent: z
        .number()
        .min(SMALLEST_PERCENT)
        .max(100)
        .optional()
        .describe('Position size as % of balance. Requires referencePrice (or price/stopPrice).'),
      referencePrice: z.number().optional(),
      price: z.string().optional(),
      stopPrice: z.string().optional(),
      marketType,
      reduceOnly: z.boolean().optional(),
    },
    run: (input) =>
      writeOnPaper('trading.place_order', input, () => trpc.mutate('trading.createOrder', input)),
  }),
  defineTool({
    name: 'trading.cancel_order',
    description: paperOnly('Cancel an open order.'),
    input: { walletId, idempotencyKey, symbol: z.string(), orderId: z.string(), marketType },
    run: (input) =>
      writeOnPaper('trading.cancel_order', input, () => trpc.mutate('trading.cancelOrder', input)),
  }),
  defineTool({
    name: 'trading.close_position',
    description: paperOnly('Close an open position.'),
    input: { walletId, idempotencyKey, positionId: z.string(), exitPrice: z.string().optional().describe('Defaults to the market price.') },
    run: (input) =>
      writeOnPaper('trading.close_position', input, () => trpc.mutate('trading.closePosition', { ...input, id: input.positionId })),
  }),
  defineTool({
    name: 'trading.set_sl_tp',
    description: paperOnly('Set or update the stop loss and/or the take profit of an open trade. Provide at least one of them.'),
    input: {
      walletId,
      idempotencyKey,
      executionId: z.string(),
      stopLoss: z.number().optional().describe('Trigger price for stop-loss.'),
      takeProfit: z.number().optional().describe('Trigger price for take-profit.'),
    },
    run: (input) =>
      writeOnPaper('trading.set_sl_tp', input, () => trpc.mutate('trading.updateTradeExecutionSLTP', { ...input, id: input.executionId })),
  }),
  defineTool({
    name: 'health.check',
    description: 'Confirm the backend tRPC endpoint is reachable.',
    input: {},
    run: async () => ({ trpc: await trpc.health(), sessionCookie: process.env.MM_MCP_SESSION_COOKIE ? 'set' : 'unset' }),
  }),
];

await serveTools({
  name: '@marketmind/mcp-trading',
  version: '1.0.0',
  tools,
  health: async () => ({ baseUrl: await trpc.baseUrl() }),
});
