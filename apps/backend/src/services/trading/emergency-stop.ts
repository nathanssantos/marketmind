import type { EmergencyStopProblem, FuturesPosition } from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions } from '../../db/schema';
import { getPositions } from '../binance-futures-client';
import { logger, serializeError } from '../logger';
import { syncAndBroadcastLiveWalletSnapshot } from '../wallet-snapshot';
import { withWriteLock } from '../write-op-mutex';
import { stopSymbol, type SymbolStop } from './emergency-stop-close';
import { waitForAutomaticEntries } from './emergency-stop-entries';
import { cancelEntries, readOpenOrders, type ExchangeAccount } from './emergency-stop-orders';
import { describeEmergencyStopProblem } from './emergency-stop-problems';

export interface EmergencyStopOutcome {
  positionsClosed: number;
  problems: EmergencyStopProblem[];
}

const readPositions = async ({ wallet, client }: ExchangeAccount): Promise<FuturesPosition[]> => {
  try {
    return await getPositions(client, { walletId: wallet.id });
  } catch (error) {
    logger.warn({ walletId: wallet.id, error: serializeError(error) }, '[EmergencyStop] Positions could not be read, reading them once more');
    return getPositions(client, { walletId: wallet.id });
  }
};

const readPositionsLeft = async (account: ExchangeAccount): Promise<{ positions: FuturesPosition[]; failure: EmergencyStopProblem | null }> => {
  try {
    return { positions: await readPositions(account), failure: null };
  } catch (error) {
    return { positions: [], failure: { code: 'positionsNotReadable', params: { reason: serializeError(error) } } };
  }
};

const readSymbolsWithOpenTrades = async (walletId: string): Promise<string[]> => {
  const trades = await db
    .select({ symbol: tradeExecutions.symbol })
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.walletId, walletId), eq(tradeExecutions.status, 'open'), eq(tradeExecutions.marketType, 'FUTURES')));
  return trades.map(({ symbol }) => symbol);
};

const withoutRepeats = (problems: EmergencyStopProblem[]): EmergencyStopProblem[] =>
  [...new Map(problems.map((problem) => [describeEmergencyStopProblem(problem), problem])).values()];

const stopSymbols = async (account: ExchangeAccount, symbols: string[]): Promise<Array<SymbolStop & { symbol: string }>> =>
  Promise.all([...new Set(symbols)].map(async (symbol) => {
    try {
      return { symbol, ...(await withWriteLock(account.wallet.id, symbol, () => stopSymbol(account, symbol))) };
    } catch (error) {
      logger.error({ walletId: account.wallet.id, symbol, error: serializeError(error) }, '[EmergencyStop] The close of a symbol did not finish');
      return { symbol, positionClosed: false, problems: [{ code: 'closeNotConfirmed' as const, params: { symbol } }] };
    }
  }));

export const stopLiveFuturesAccount = async (account: ExchangeAccount): Promise<EmergencyStopOutcome> => {
  const { wallet, client } = account;
  const [{ openOrders, failure }, positionsBefore] = await Promise.all([readOpenOrders(client), readPositions(account).catch(() => null)]);
  const entryProblems = await cancelEntries({ ...account, openOrders, positions: positionsBefore });

  const positions = await readPositions(account);
  const firstPass = await stopSymbols(account, [...positions.map(({ symbol }) => symbol), ...(await readSymbolsWithOpenTrades(wallet.id))]);

  const symbolsWithProblems = new Set(firstPass.filter(({ problems }) => problems.length > 0).map(({ symbol }) => symbol));
  const entriesStillInProgress = await waitForAutomaticEntries(wallet.id);
  const [ordersLeft, positionsLeft] = await Promise.all([readOpenOrders(client), readPositionsLeft(account)]);
  const symbolsLeft = [...[...positionsLeft.positions, ...ordersLeft.openOrders].map(({ symbol }) => symbol), ...(await readSymbolsWithOpenTrades(wallet.id))]
    .filter((symbol) => !symbolsWithProblems.has(symbol));
  const secondPass = await stopSymbols(account, symbolsLeft);
  const lastPositions = secondPass.length > 0 ? await readPositionsLeft(account) : { ...positionsLeft, positions: [] };

  await syncAndBroadcastLiveWalletSnapshot({ db }, wallet, client);

  const stops = [...firstPass, ...secondPass];
  const closedSymbols = new Set(stops.filter(({ positionClosed }) => positionClosed).map(({ symbol }) => symbol));
  const reportedSymbols = new Set(stops.filter(({ problems }) => problems.length > 0).map(({ symbol }) => symbol));
  const positionsStillThere = lastPositions.positions.filter(({ symbol }) => !reportedSymbols.has(symbol));
  const readFailure = ordersLeft.failure ?? (symbolsWithProblems.size > 0 ? failure : null);
  const isStillAProblem = (problem: EmergencyStopProblem): boolean => {
    if (problem.code === 'entryOutcomeUnknown') return !closedSymbols.has(problem.params.symbol);
    if (problem.code === 'orderNotCancelled') return ordersLeft.failure !== null || symbolsWithProblems.has(problem.params.symbol);
    return true;
  };
  return {
    positionsClosed: closedSymbols.size,
    problems: withoutRepeats([
      ...[readFailure, positionsLeft.failure ?? lastPositions.failure].filter((problem) => problem !== null),
      ...entriesStillInProgress,
      ...entryProblems.filter(isStillAProblem),
      ...stops.flatMap(({ problems }) => problems),
      ...positionsStillThere.map(({ symbol }): EmergencyStopProblem => ({ code: 'closeNotConfirmed', params: { symbol } })),
    ]),
  };
};
