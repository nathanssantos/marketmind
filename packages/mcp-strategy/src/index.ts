#!/usr/bin/env node
import { defineTool, serveTools } from '@marketmind/agent-kit';
import { createTrpcClient } from '@marketmind/agent-kit/trpc';
import { z } from 'zod';
import { createUserStrategy, exportStrategy, listStrategies, strategyDirs } from './strategies.js';

const DEFAULT_CAPITAL = 10_000;

const trpc = createTrpcClient();

const metricsOf = async (backtestId: string): Promise<unknown> => {
  const result = (await trpc.query('backtest.getResult', { id: backtestId })) as { status: string; config: unknown; metrics?: unknown };
  return { id: backtestId, status: result.status, config: result.config, metrics: result.metrics ?? null };
};

const tools = [
  defineTool({
    name: 'strategy.list',
    description: 'List every available Pine strategy (builtin + user). Returns header metadata only — use `strategy.export` for the full source.',
    input: {},
    run: listStrategies,
  }),
  defineTool({
    name: 'strategy.export',
    description: 'Read the full Pine source for a single strategy by id.',
    input: { id: z.string() },
    run: ({ id }) => exportStrategy(id),
  }),
  defineTool({
    name: 'strategy.create',
    description: 'Write a new Pine strategy to the user strategies directory. Validates the header (`// @id`, `// @name`, `//@version=5`).',
    input: {
      id: z.string().describe('lowercase + digits + hyphens; must match `// @id` header'),
      pine: z.string().describe('Full Pine source'),
      overwrite: z.boolean().default(false),
    },
    run: createUserStrategy,
  }),
  defineTool({
    name: 'strategy.run',
    description: 'Start a backtest of one strategy on the running backend. Returns its `backtestId`; read it with `strategy.getResult`.',
    input: {
      strategyId: z.string(),
      symbol: z.string(),
      interval: z.string().describe('e.g. "1m", "5m", "1h", "1d"'),
      startDate: z.string().describe('ISO date'),
      endDate: z.string().describe('ISO date'),
      initialCapital: z.number().positive().default(DEFAULT_CAPITAL),
      exchange: z.enum(['BINANCE', 'INTERACTIVE_BROKERS']).optional(),
      assetClass: z.enum(['CRYPTO', 'STOCKS']).optional(),
      strategyParams: z.record(z.string(), z.number()).optional().describe('Values for the inputs of the strategy'),
    },
    run: ({ strategyId, ...input }) => trpc.mutate('backtest.run', { ...input, setupTypes: [strategyId] }),
  }),
  defineTool({
    name: 'strategy.diff',
    description: 'Put the settings and metrics of two finished backtests side by side.',
    input: { backtestIdA: z.string(), backtestIdB: z.string() },
    run: async ({ backtestIdA, backtestIdB }) => {
      const [a, b] = await Promise.all([metricsOf(backtestIdA), metricsOf(backtestIdB)]);
      return { a, b };
    },
  }),
  defineTool({
    name: 'strategy.getResult',
    description: 'Fetch a backtest result by id. Its `status` is RUNNING until it finishes.',
    input: { id: z.string() },
    run: ({ id }) => trpc.query('backtest.getResult', { id }),
  }),
  defineTool({
    name: 'strategy.listBacktests',
    description: 'List recent backtests.',
    input: {},
    run: () => trpc.query('backtest.list'),
  }),
];

await serveTools({
  name: '@marketmind/mcp-strategy',
  version: '1.0.0',
  tools,
  health: async () => ({ baseUrl: await trpc.baseUrl(), dirs: strategyDirs }),
});
