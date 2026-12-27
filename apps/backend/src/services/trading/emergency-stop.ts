import type { EmergencyStopProblem, FuturesPosition } from '@marketmind/types';
import { db } from '../../db';
import { getPositions } from '../binance-futures-client';
import { logger, serializeError } from '../logger';
import { syncAndBroadcastLiveWalletSnapshot } from '../wallet-snapshot';
import { withWriteLock } from '../write-op-mutex';
import { stopSymbol, type SymbolStop } from './emergency-stop-close';
import { waitForAutomaticEntries } from './emergency-stop-entries';
import { cancelEntries, readOpenOrders, readSymbolsWithOpenTrades, type ExchangeAccount, type OpenOrdersRead } from './emergency-stop-orders';
import { withoutRepeatedProblems } from './emergency-stop-problems';
import { continueWhenRecordsFail } from './emergency-stop-records';

const LONGEST_WAIT_FOR_LOCK_MS = 5_000;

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

const symbolsOfOpenTrades = async (walletId: string): Promise<string[]> =>
  (await continueWhenRecordsFail({ walletId, step: 'read the symbols with an open trade', run: () => readSymbolsWithOpenTrades(walletId) })) ?? [];

interface PassedLocks {
  symbols: Set<string>;
  stillHeld: Set<string>;
}

interface LockedStop<Result> {
  walletId: string;
  symbol: string;
  passedLocks: PassedLocks;
  run: () => Promise<Result>;
}

const runWhenFreeOrAfterTheLimit = <Result>({ walletId, symbol, passedLocks, run }: LockedStop<Result>): Promise<Result> => {
  if (passedLocks.stillHeld.has(symbol)) return run();

  return new Promise((resolve, reject) => {
    let gaveUpItsPlace = false;
    const limit = setTimeout(() => {
      gaveUpItsPlace = true;
      passedLocks.symbols.add(symbol);
      passedLocks.stillHeld.add(symbol);
      logger.warn({ walletId, symbol }, '[EmergencyStop] Another operation holds this symbol for too long, closing it without waiting');
      run().then(resolve, reject);
    }, LONGEST_WAIT_FOR_LOCK_MS);

    void withWriteLock(walletId, symbol, async () => {
      if (gaveUpItsPlace) {
        passedLocks.stillHeld.delete(symbol);
        return;
      }
      clearTimeout(limit);
      await run().then(resolve, reject);
    });
  });
};

const stopSymbols = async (account: ExchangeAccount, symbols: string[], passedLocks: PassedLocks): Promise<Array<SymbolStop & { symbol: string }>> =>
  Promise.all([...new Set(symbols)].map(async (symbol) => {
    try {
      const stop = await runWhenFreeOrAfterTheLimit({ walletId: account.wallet.id, symbol, passedLocks, run: () => stopSymbol(account, symbol) });
      return { symbol, ...stop };
    } catch (error) {
      logger.error({ walletId: account.wallet.id, symbol, error: serializeError(error) }, '[EmergencyStop] The close of a symbol did not finish');
      return { symbol, state: 'NOT_CLOSED' as const, problems: [{ code: 'closeNotConfirmed' as const, params: { symbol } }] };
    }
  }));

const notClosedIn = (stops: Array<SymbolStop & { symbol: string }>): Set<string> =>
  new Set(stops.filter(({ state }) => state === 'NOT_CLOSED').map(({ symbol }) => symbol));

const readSymbolsLeft = async (account: ExchangeAccount, { symbols, stillHeld }: PassedLocks) => {
  let heldBeforeTheRead: Set<string>;
  let positionsLeft: Awaited<ReturnType<typeof readPositionsLeft>>;
  let ordersLeft: OpenOrdersRead | null;
  do {
    heldBeforeTheRead = new Set(stillHeld);
    [positionsLeft, ordersLeft] = await Promise.all([readPositionsLeft(account), symbols.size > 0 ? readOpenOrders(account.client) : null]);
  } while ([...heldBeforeTheRead].some((symbol) => !stillHeld.has(symbol)));

  const symbolsWithOrders = new Set(ordersLeft?.openOrders.map(({ symbol }) => symbol));
  const notSure = [...symbols].filter((symbol) => heldBeforeTheRead.has(symbol) || symbolsWithOrders.has(symbol));
  return { ...positionsLeft, orderFailure: ordersLeft?.failure ?? null, symbols: [...positionsLeft.positions.map(({ symbol }) => symbol), ...notSure] };
};

export const stopLiveFuturesAccount = async (account: ExchangeAccount): Promise<EmergencyStopOutcome> => {
  const { wallet, client } = account;
  const [{ openOrders, failure }, positionsBefore] = await Promise.all([readOpenOrders(client), readPositions(account).catch(() => null)]);
  const [entryProblems, symbolsWithTrades] = await Promise.all([
    cancelEntries({ ...account, openOrders, positions: positionsBefore }),
    symbolsOfOpenTrades(wallet.id),
  ]);

  const passedLocks: PassedLocks = { symbols: new Set(), stillHeld: new Set() };
  const positions = await readPositions(account);
  const firstPass = await stopSymbols(account, [...positions.map(({ symbol }) => symbol), ...symbolsWithTrades], passedLocks);

  const symbolsNotClosed = notClosedIn(firstPass);
  const entriesStillInProgress = await waitForAutomaticEntries(wallet.id);
  const [ordersLeft, positionsLeft] = await Promise.all([readOpenOrders(client), readPositionsLeft(account)]);
  const symbolsLeft = [...[...positionsLeft.positions, ...ordersLeft.openOrders].map(({ symbol }) => symbol), ...(await symbolsOfOpenTrades(wallet.id))]
    .filter((symbol) => !symbolsNotClosed.has(symbol));
  const secondPass = await stopSymbols(account, symbolsLeft, passedLocks);

  await continueWhenRecordsFail({ walletId: wallet.id, step: 'refresh the balance', run: () => syncAndBroadcastLiveWalletSnapshot({ db }, wallet, client) });
  const nothingToReadAgain = secondPass.length === 0 && passedLocks.symbols.size === 0;
  const lastRead = nothingToReadAgain ? { failure: positionsLeft.failure, orderFailure: null, symbols: [] } : await readSymbolsLeft(account, passedLocks);

  const closedSymbols = new Set([...firstPass, ...secondPass].filter(({ state }) => state === 'CLOSED').map(({ symbol }) => symbol));
  const lastStops = [...new Map([...firstPass, ...secondPass].map((stop) => [stop.symbol, stop])).values()];
  const symbolsReportedAsOpen = notClosedIn(lastStops);
  const symbolsNotConfirmed = lastRead.symbols.filter((symbol) => !symbolsReportedAsOpen.has(symbol));
  const readFailure = ordersLeft.failure ?? lastRead.orderFailure ?? (symbolsNotClosed.size > 0 ? failure : null);
  const isStillAProblem = (problem: EmergencyStopProblem): boolean => {
    if (problem.code === 'entryOutcomeUnknown') return !closedSymbols.has(problem.params.symbol);
    if (problem.code === 'orderNotCancelled') return ordersLeft.failure !== null || symbolsNotClosed.has(problem.params.symbol);
    return true;
  };
  return {
    positionsClosed: closedSymbols.size,
    problems: withoutRepeatedProblems([
      ...[readFailure, positionsLeft.failure ?? lastRead.failure].filter((problem) => problem !== null),
      ...entriesStillInProgress,
      ...entryProblems.filter(isStillAProblem),
      ...lastStops.flatMap(({ problems }) => problems),
      ...symbolsNotConfirmed.map((symbol): EmergencyStopProblem => ({ code: 'closeNotConfirmed', params: { symbol } })),
    ]),
  };
};
