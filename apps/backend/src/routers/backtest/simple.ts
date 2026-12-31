import type { BacktestConfig, BacktestResult, SimpleBacktestInput } from '@marketmind/types';
import { simpleBacktestInputSchema } from '@marketmind/types';
import { z } from 'zod';
import { DEFAULT_ENABLED_SETUPS } from '../../constants';
import { BacktestEngine } from '../../services/backtesting/BacktestEngine';
import { BacktestProgressReporter } from '../../services/backtesting/BacktestProgressReporter';
import { logger } from '../../logging/logger';
import { protectedProcedure } from '../../trpc';
import { generateEntityId } from '../../utils/id';
import { notFound } from '../../utils/trpc-errors';
import {
  backtestResults,
  describeFailure,
  findRunForUser,
  inFlightRuns,
  listRunsForUser,
  persistTerminalRun,
  setCacheEntry,
  summarizeRun,
  type CachedBacktestResult,
} from './shared';

const buildBacktestConfig = (input: SimpleBacktestInput): BacktestConfig => ({
  ...input,
  setupTypes: input.setupTypes ?? [...DEFAULT_ENABLED_SETUPS],
  marketType: input.marketType ?? 'FUTURES',
});

interface StartedRun {
  id: string;
  userId: string;
  startTime: number;
  input: SimpleBacktestInput;
  reporter: BacktestProgressReporter;
}

const finishRun = async ({ id, userId, startTime, input }: StartedRun, outcome: Partial<BacktestResult> & { status: 'COMPLETED' | 'FAILED' }): Promise<void> => {
  const finished = {
    ...outcome,
    id,
    config: input,
    startTime: new Date(startTime).toISOString(),
    endTime: new Date().toISOString(),
    duration: Date.now() - startTime,
  };
  setCacheEntry(id, finished);
  await persistTerminalRun(userId, finished);
};

const executeRun = async (run: StartedRun): Promise<void> => {
  const { id: backtestId, input, reporter } = run;
  try {
    const result = await new BacktestEngine().run(buildBacktestConfig(input), undefined, reporter);
    await finishRun(run, { ...result, status: 'COMPLETED' });
    logger.info({ backtestId, ...summarizeRun(result, input.initialCapital) }, 'Backtest completed successfully');
    reporter.complete(backtestId);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    logger.error({ backtestId, ...describeFailure(error) }, 'Backtest failed');
    await finishRun(run, { status: 'FAILED', error: message });
    reporter.fail(message);
  } finally {
    inFlightRuns.delete(backtestId);
  }
};

const toListEntry = ({ id, status, config, metrics, startTime }: CachedBacktestResult) => {
  const initialCapital = config?.initialCapital ?? 0;
  const totalPnl = metrics?.totalPnl ?? 0;
  return {
    id,
    symbol: config?.symbol ?? '',
    interval: config?.interval ?? '',
    startDate: config?.startDate ?? '',
    endDate: config?.endDate ?? '',
    initialCapital,
    finalEquity: initialCapital + totalPnl,
    totalPnl,
    totalPnlPercent: metrics?.totalPnlPercent ?? 0,
    winRate: metrics?.winRate ?? 0,
    totalTrades: metrics?.totalTrades ?? 0,
    maxDrawdown: metrics?.maxDrawdown ?? 0,
    sharpeRatio: metrics?.sharpeRatio,
    createdAt: startTime ?? '',
    status,
  };
};

const newestFirst = (a: string, b: string): number => new Date(b).getTime() - new Date(a).getTime();

export const simpleProcedures = {
  run: protectedProcedure
    .input(simpleBacktestInputSchema)
    .mutation(({ ctx, input }) => {
      const backtestId = generateEntityId();
      const startTime = Date.now();
      const userId = ctx.user.id;

      setCacheEntry(backtestId, { id: backtestId, status: 'RUNNING', config: input, startTime: new Date(startTime).toISOString() });

      const { symbol, interval, startDate, endDate } = input;
      logger.info({ backtestId, symbol, interval, startDate, endDate }, 'Starting backtest');

      const reporter = new BacktestProgressReporter({ backtestId, userId, wsService: ctx.websocket });
      inFlightRuns.set(backtestId, executeRun({ id: backtestId, userId, startTime, input, reporter }));

      return { backtestId };
    }),

  getResult: protectedProcedure
    .input(z.object({ id: z.string() }))
    .query(async ({ ctx, input }) => {
      const result = await findRunForUser(input.id, ctx.user.id);
      if (!result) throw notFound('Backtest result');
      return result;
    }),

  getActiveRuns: protectedProcedure.query(() =>
    Array.from(backtestResults.values(), ({ data }) => data)
      .filter(({ status }) => status === 'RUNNING')
      .map(({ id, config, startTime }) => ({
        id,
        symbol: config?.symbol ?? '',
        interval: config?.interval ?? '',
        startTime: startTime ?? '',
      }))
      .sort((a, b) => newestFirst(a.startTime, b.startTime))),

  list: protectedProcedure.query(async ({ ctx }) => {
    const runs = await listRunsForUser(ctx.user.id);
    return runs.map(toListEntry).sort((a, b) => newestFirst(a.createdAt, b.createdAt));
  }),
};
