import { logger } from '../../logging/logger';

const ENTRY_MOVE_WAIT_MS = 60_000;

export interface EntryMove {
  walletId: string;
  symbol: string;
  orderId: string;
  newClientOrderId: string;
}

export interface EntryOrderReport {
  walletId: string;
  symbol: string;
  orderId: string;
  clientOrderId: string;
}

interface MoveUnderWay extends EntryMove {
  ended: Promise<unknown>;
}

const movesUnderWay = new Map<string, MoveUnderWay>();

const keyOf = ({ walletId, symbol }: Pick<EntryMove, 'walletId' | 'symbol'>): string => `${walletId}:${symbol}`;

const concernsTheMove = (move: EntryMove, report: EntryOrderReport): boolean =>
  report.orderId === move.orderId || report.clientOrderId === move.newClientOrderId;

export const runEntryMove = async <T>(entryMove: EntryMove, move: () => Promise<T>): Promise<T> => {
  const key = keyOf(entryMove);
  const running = move();
  movesUnderWay.set(key, { ...entryMove, ended: running.catch(() => undefined) });
  try {
    return await running;
  } finally {
    movesUnderWay.delete(key);
  }
};

export const waitForEntryMove = async (report: EntryOrderReport): Promise<void> => {
  const move = movesUnderWay.get(keyOf(report));
  if (!move || !concernsTheMove(move, report)) return;

  let timer: ReturnType<typeof setTimeout> | undefined;
  const waitedEnough = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      logger.warn({ ...report, waitedMs: ENTRY_MOVE_WAIT_MS }, '[FuturesUserStream] Entry still being moved after the wait limit, report handled now');
      resolve();
    }, ENTRY_MOVE_WAIT_MS);
  });
  await Promise.race([move.ended, waitedEnough]);
  clearTimeout(timer);
};
