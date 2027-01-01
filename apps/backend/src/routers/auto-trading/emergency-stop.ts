import type { EmergencyStopProblem, MarketType } from '@marketmind/types';
import { calculatePnl } from '@marketmind/utils';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { autoTradingConfig, tradeExecutions, type TradeExecution, type Wallet } from '../../db/schema';
import { logger } from '../../logging/logger';
import { autoTradingScheduler } from '../../services/auto-trading/auto-trading-scheduler';
import { mapBinanceErrorToTRPC } from '../../services/binance/binance-error-handler';
import { createBinanceFuturesClient, isPaperWallet } from '../../services/binance/binance-futures-client';
import { positionMonitorService } from '../../services/position-monitor';
import { stopLiveFuturesAccount } from '../../services/trading/emergency-stop';
import { waitForAutomaticEntries } from '../../services/trading/emergency-stop-entries';
import { describeEmergencyStopProblem, withoutRepeatedProblems } from '../../services/trading/emergency-stop-problems';
import { withinRecordsLimit } from '../../services/trading/emergency-stop-records';
import { closeExecutionAndBroadcast } from '../../services/wallets/wallet-broadcast';
import { serializeError } from '../../utils/errors';
import { conflict } from '../../utils/trpc-errors';
import { log } from './log';

const emergencyStopsInFlight = new Set<string>();

interface StoppedAutomation {
  watchersStopped: number;
  problems: EmergencyStopProblem[];
}

interface StopAnswer {
  success: boolean;
  watchersStopped: number;
  positionsClosed: number;
  errors: string[];
  problems: EmergencyStopProblem[];
}

const stopAutomation = async (walletId: string): Promise<StoppedAutomation> => {
  const steps = await Promise.allSettled([
    withinRecordsLimit(() => autoTradingScheduler.stopAllWatchersForWallet(walletId)),
    withinRecordsLimit(async () => db.update(autoTradingConfig).set({ isEnabled: false, updatedAt: new Date() }).where(eq(autoTradingConfig.walletId, walletId))),
  ]);
  const problems = withoutRepeatedProblems(steps.flatMap((step): EmergencyStopProblem[] =>
    step.status === 'rejected' ? [{ code: 'automationNotStopped', params: { reason: serializeError(step.reason) } }] : []));
  for (const problem of problems) logger.error({ walletId, error: describeEmergencyStopProblem(problem) }, '[EmergencyStop] Automation not fully stopped');

  const [watchers] = steps;
  return { watchersStopped: watchers.status === 'fulfilled' ? 1 : 0, problems };
};

const stopLiveFutures = async (wallet: Wallet): Promise<Awaited<ReturnType<typeof stopLiveFuturesAccount>>> => {
  const client = createBinanceFuturesClient(wallet);
  try {
    return await stopLiveFuturesAccount({ wallet, client });
  } catch (error) {
    throw mapBinanceErrorToTRPC(error);
  }
};

const readOpenExecutions = (walletId: string, marketType: MarketType): Promise<TradeExecution[]> =>
  db
    .select()
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.walletId, walletId), eq(tradeExecutions.status, 'open'), eq(tradeExecutions.marketType, marketType)));

const readCurrentPrice = async (symbol: string, marketType: MarketType): Promise<number | null> => {
  try {
    return await positionMonitorService.getCurrentPrice(symbol, marketType);
  } catch {
    return null;
  }
};

const closePaperExecution = async (execution: TradeExecution, marketType: MarketType, exitPrice: number | null): Promise<void> => {
  const result = exitPrice === null ? null : calculatePnl({
    entryPrice: parseFloat(execution.entryPrice),
    exitPrice,
    quantity: parseFloat(execution.quantity),
    side: execution.side,
    marketType,
    leverage: execution.leverage ?? 1,
    accumulatedFunding: parseFloat(execution.accumulatedFunding ?? '0'),
  });
  await closeExecutionAndBroadcast(execution, {
    exitPrice,
    exitReason: 'EMERGENCY_STOP',
    exitSource: 'MANUAL',
    pnl: (result?.netPnl ?? 0) + parseFloat(execution.partialClosePnl ?? '0'),
    pnlPercent: result?.pnlPercent ?? 0,
    ...(result ? { fees: result.totalFees } : {}),
  });
};

const closePaperExecutions = async (executions: TradeExecution[]): Promise<void> => {
  const closes = await Promise.all(executions.map(async (execution) => {
    const marketType = execution.marketType ?? 'FUTURES';
    return { execution, marketType, exitPrice: await readCurrentPrice(execution.symbol, marketType) };
  }));
  for (const { execution, marketType, exitPrice } of closes) await closePaperExecution(execution, marketType, exitPrice);
};

const listProblemsOfLiveSpot = async (walletId: string): Promise<EmergencyStopProblem[]> => {
  const entriesStillInProgress = await waitForAutomaticEntries(walletId);
  const openExecutions = await readOpenExecutions(walletId, 'SPOT');
  if (openExecutions.length === 0) return entriesStillInProgress;

  log('! SPOT wallet emergency stop - positions NOT closed on exchange, manual close required', { walletId, openExecutions: openExecutions.length });
  return [...entriesStillInProgress, { code: 'spotPositionsNotClosed', params: {} }];
};

const closeEverythingOf = async (wallet: Wallet): Promise<{ positionsClosed: number; problems: EmergencyStopProblem[] }> => {
  const marketType = wallet.marketType ?? 'FUTURES';
  if (isPaperWallet(wallet)) {
    await closePaperExecutions(await readOpenExecutions(wallet.id, marketType));
    return { positionsClosed: 0, problems: [] };
  }
  return marketType === 'FUTURES' ? stopLiveFutures(wallet) : { positionsClosed: 0, problems: await listProblemsOfLiveSpot(wallet.id) };
};

export const stopWallet = async (wallet: Wallet): Promise<StopAnswer> => {
  const walletId = wallet.id;
  if (emergencyStopsInFlight.has(walletId)) throw conflict('An emergency stop for this wallet is already in progress');
  emergencyStopsInFlight.add(walletId);

  try {
    log('! EMERGENCY STOP initiated', { walletId });
    const automation = await stopAutomation(walletId);
    const { positionsClosed, problems: closeProblems } = await closeEverythingOf(wallet);
    const problems = [...automation.problems, ...closeProblems];
    const result = { watchersStopped: automation.watchersStopped, positionsClosed, errors: problems.map(describeEmergencyStopProblem) };
    log('! EMERGENCY STOP completed', { walletId, ...result });
    return { success: problems.length === 0, ...result, problems };
  } finally {
    emergencyStopsInFlight.delete(walletId);
  }
};
