import type { PositionSide } from '@marketmind/types';
import type { USDMClient } from 'binance';
import { and, eq } from 'drizzle-orm';
import { STARTUP_CONFIG } from '../../constants';
import { db } from '../../db';
import { tradeExecutions } from '../../db/schema';
import { getOpenAlgoOrders, getOpenOrders } from '../binance/binance-futures-client';
import { logger } from '../../logging/logger';

const CYCLE_AT_BOOT = 1;
const POSITION_SYNC_CYCLES_BEFORE_FIRST_ORDER_SYNC =
  Math.floor(STARTUP_CONFIG.ORDER_SYNC_DELAY_MS / STARTUP_CONFIG.POSITION_SYNC_INTERVAL_MS) + CYCLE_AT_BOOT;
const MARGIN_OVER_WORST_REGIME = 2;

export const MAX_SYNC_CYCLES_WAITING_FOR_PENDING_ENTRY = POSITION_SYNC_CYCLES_BEFORE_FIRST_ORDER_SYNC * MARGIN_OVER_WORST_REGIME;

const ENTRY_ORDER_RESTING_UNFILLED = 'NEW';
const ENTRY_ORDER_PARTLY_FILLED = 'PARTIALLY_FILLED';
const ENTRY_ORDER_NO_LONGER_OPEN = 'NO_LONGER_OPEN';
const ENTRY_ORDER_NOT_READ = 'NOT_READ';
const FIRST_CYCLE = 1;

interface OpenOrdersOfSymbol {
  regularOrders: readonly { orderId: string; executedQty: string }[];
  algoOrders: readonly { algoId: string; algoStatus: string }[];
}

const entryOrderStatusOnExchange = (entryOrderId: string, openOrders: OpenOrdersOfSymbol | null): string => {
  if (!openOrders) return ENTRY_ORDER_NOT_READ;

  const regularOrder = openOrders.regularOrders.find((order) => order.orderId === entryOrderId);
  if (regularOrder) return parseFloat(regularOrder.executedQty) > 0 ? ENTRY_ORDER_PARTLY_FILLED : ENTRY_ORDER_RESTING_UNFILLED;

  const algoOrder = openOrders.algoOrders.find((order) => order.algoId === entryOrderId);
  return algoOrder ? algoOrder.algoStatus : ENTRY_ORDER_NO_LONGER_OPEN;
};

const readOpenOrdersOfSymbol = async (client: USDMClient, symbol: string): Promise<OpenOrdersOfSymbol | null> => {
  try {
    const [regularOrders, algoOrders] = await Promise.all([getOpenOrders(client, symbol), getOpenAlgoOrders(client, symbol)]);
    return { regularOrders, algoOrders };
  } catch {
    return null;
  }
};

interface EntryExplainingPosition {
  executionId: string;
  entryOrderId: string;
  entryOrderStatus: string;
}

export const findEntriesExplainingPosition = async ({ client, symbol, pendingEntries }: {
  client: USDMClient;
  symbol: string;
  pendingEntries: readonly { id: string; entryOrderId: string | null }[];
}): Promise<EntryExplainingPosition[]> => {
  const entriesWithOrder = pendingEntries.flatMap(({ id, entryOrderId }) => (entryOrderId ? [{ executionId: id, entryOrderId }] : []));
  if (entriesWithOrder.length === 0) return [];

  const openOrders = await readOpenOrdersOfSymbol(client, symbol);
  return entriesWithOrder
    .map((entry) => ({ ...entry, entryOrderStatus: entryOrderStatusOnExchange(entry.entryOrderId, openOrders) }))
    .filter(({ entryOrderStatus }) => entryOrderStatus !== ENTRY_ORDER_RESTING_UNFILLED);
};

interface SyncCycle {
  number: number | null;
}

export interface WalletSync {
  walletId: string;
  isRunning: boolean;
  cycle: SyncCycle;
}

interface PositionWithoutOpenExecution {
  walletId: string;
  cycle: number;
  client: USDMClient;
  symbol: string;
  side: PositionSide;
}

interface PendingEntryWait {
  walletId: string;
  entryOrderId: string;
  cyclesWaited: number;
  lastCycle: number;
}

interface WaitedCycle extends EntryExplainingPosition {
  walletId: string;
  symbol: string;
  side: PositionSide;
}

export class PendingEntryWaits {
  private readonly lastSyncByWallet = new Map<string, WalletSync>();
  private readonly lastCycleByWallet = new Map<string, number>();
  private readonly waitByPendingExecution = new Map<string, PendingEntryWait>();

  startSync(walletId: string): WalletSync {
    const previousSync = this.lastSyncByWallet.get(walletId);
    const sync = { walletId, isRunning: true, cycle: previousSync?.isRunning ? previousSync.cycle : { number: null } };
    this.lastSyncByWallet.set(walletId, sync);
    return sync;
  }

  endSync(sync: WalletSync): void {
    sync.isRunning = false;
  }

  numberCycle({ walletId, cycle }: WalletSync): number {
    if (cycle.number !== null) return cycle.number;

    const cycleNumber = (this.lastCycleByWallet.get(walletId) ?? 0) + 1;
    cycle.number = cycleNumber;
    this.lastCycleByWallet.set(walletId, cycleNumber);

    for (const [executionId, wait] of this.waitByPendingExecution) {
      if (wait.walletId === walletId && wait.lastCycle < cycleNumber - 1) this.waitByPendingExecution.delete(executionId);
    }

    return cycleNumber;
  }

  async explains({ walletId, cycle, client, symbol, side }: PositionWithoutOpenExecution): Promise<boolean> {
    const pendingEntries = await db
      .select({ id: tradeExecutions.id, entryOrderId: tradeExecutions.entryOrderId })
      .from(tradeExecutions)
      .where(
        and(
          eq(tradeExecutions.walletId, walletId),
          eq(tradeExecutions.symbol, symbol),
          eq(tradeExecutions.side, side),
          eq(tradeExecutions.status, 'pending'),
          eq(tradeExecutions.marketType, 'FUTURES'),
        ),
      );

    let explained = false;
    for (const entry of await findEntriesExplainingPosition({ client, symbol, pendingEntries })) {
      if (this.waitOneMoreCycle({ walletId, symbol, side, ...entry }, cycle)) explained = true;
    }

    return explained;
  }

  private waitOneMoreCycle(waited: WaitedCycle, cycle: number): boolean {
    const { walletId, executionId, entryOrderId } = waited;
    const wait = this.waitByPendingExecution.get(executionId);
    const previous = wait?.entryOrderId === entryOrderId ? wait : null;
    if (previous && previous.lastCycle >= cycle) return previous.cyclesWaited <= MAX_SYNC_CYCLES_WAITING_FOR_PENDING_ENTRY;

    const cyclesWaited = (previous?.cyclesWaited ?? 0) + 1;
    this.waitByPendingExecution.set(executionId, { walletId, entryOrderId, cyclesWaited, lastCycle: cycle });

    if (cyclesWaited === FIRST_CYCLE) {
      logger.info(waited, '[PositionSync] Position on the exchange is explained by a pending entry — not adopted, waiting for the entry to open');
    }
    if (cyclesWaited === MAX_SYNC_CYCLES_WAITING_FOR_PENDING_ENTRY + 1) {
      logger.warn(
        { ...waited, cyclesWaited: MAX_SYNC_CYCLES_WAITING_FOR_PENDING_ENTRY },
        '[PositionSync] Pending entry was not opened in time — position no longer held for it',
      );
    }

    return cyclesWaited <= MAX_SYNC_CYCLES_WAITING_FOR_PENDING_ENTRY;
  }
}
