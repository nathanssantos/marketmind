import type { USDMClient } from 'binance';
import { and, desc, eq, gte, lt, lte, sql } from 'drizzle-orm';
import { db } from '../../db';
import { incomeEvents, wallets } from '../../db/schema';
import type { Wallet } from '../../db/schema';
import {
  createBinanceFuturesClient,
  getIncomeHistory,
  isPaperWallet,
  type IncomeHistoryRecord,
} from '../binance/binance-futures-client';
import { logger } from '../../logging/logger';
import { serializeError } from '../../utils/errors';
import { INCOME_TYPES, type IncomeType } from '../../constants/income-types';
import { INCOME_SYNC } from '../../constants/timing';
import { insertIncomeEventsReturningKeys, type InsertIncomeEventInput } from './insertIncomeEvent';
import { linkEventsToTheTradesThatHeldThem, linkIncomeToExecution } from './matcher';

const SYNTHETIC_WINDOW_MS = 60_000;

const PAGE_LIMIT = 1000;

const MAX_PAGES_PER_SYNC = 200;

const INCOME_TYPE_SET = new Set<string>(INCOME_TYPES);

const isKnownIncomeType = (type: string): type is IncomeType => INCOME_TYPE_SET.has(type);

export interface WalletSyncResult {
  walletId: string;
  walletName: string;
  fetched: number;
  inserted: number;
  linked: number;
  totalDeposits: number;
  totalWithdrawals: number;
  errors: string[];
}

export interface SyncOptions {
  startTime?: number;
  endTime?: number;
}

const getLastSyncedTime = async (walletId: string): Promise<number | null> => {
  const [latest] = await db
    .select({ t: incomeEvents.incomeTime })
    .from(incomeEvents)
    .where(eq(incomeEvents.walletId, walletId))
    .orderBy(desc(incomeEvents.incomeTime))
    .limit(1);

  return latest?.t ? latest.t.getTime() : null;
};

const toInsertRows = (wallet: Wallet, records: IncomeHistoryRecord[]): InsertIncomeEventInput[] => {
  const rows: InsertIncomeEventInput[] = [];
  for (const record of records) {
    if (!isKnownIncomeType(record.incomeType)) {
      logger.warn(
        { walletId: wallet.id, incomeType: record.incomeType, tranId: record.tranId },
        '[IncomeSync] Unknown income type — skipping',
      );
      continue;
    }

    rows.push({
      walletId: wallet.id,
      userId: wallet.userId,
      binanceTranId: record.tranId,
      incomeType: record.incomeType,
      amount: record.income,
      asset: record.asset,
      symbol: record.symbol ?? null,
      info: record.info ?? null,
      tradeId: record.tradeId ?? null,
      source: 'binance',
      incomeTime: new Date(record.time),
    });
  }
  return rows;
};

const takeOverSyntheticTransferRow = async (
  walletId: string,
  record: IncomeHistoryRecord,
): Promise<{ tookOver: boolean }> => {
  if (record.incomeType !== 'TRANSFER') return { tookOver: false };

  const amount = parseFloat(record.income);
  const absAmount = Math.abs(amount);
  const windowStart = new Date(record.time - SYNTHETIC_WINDOW_MS);
  const windowEnd = new Date(record.time + SYNTHETIC_WINDOW_MS);

  const [sibling] = await db
    .select({ id: incomeEvents.id })
    .from(incomeEvents)
    .where(
      and(
        eq(incomeEvents.walletId, walletId),
        eq(incomeEvents.incomeType, 'TRANSFER'),
        lt(incomeEvents.binanceTranId, 0),
        gte(incomeEvents.incomeTime, windowStart),
        lte(incomeEvents.incomeTime, windowEnd),
        sql`ABS(${incomeEvents.amount}::numeric) = ${absAmount}`,
      ),
    )
    .limit(1);

  if (!sibling) return { tookOver: false };

  await db.delete(incomeEvents).where(eq(incomeEvents.id, sibling.id));
  logger.info(
    { walletId, syntheticId: sibling.id, realTranId: record.tranId, amount },
    '[IncomeSync] Took over synthetic TRANSFER row with real Binance tran_id',
  );
  return { tookOver: true };
};

const updateTransferTotals = async (
  wallet: Wallet,
  records: IncomeHistoryRecord[],
  uncountedTransferTranIds: ReadonlySet<number>,
): Promise<{ deposits: number; withdrawals: number }> => {
  const walletCreatedAt = wallet.createdAt.getTime();
  let deposits = 0;
  let withdrawals = 0;

  for (const record of records) {
    if (record.incomeType !== 'TRANSFER') continue;
    if (record.time < walletCreatedAt) continue;
    if (!uncountedTransferTranIds.has(record.tranId)) continue;

    const amount = parseFloat(record.income);
    if (amount > 0) deposits += amount;
    else withdrawals += Math.abs(amount);
  }

  if (deposits === 0 && withdrawals === 0) return { deposits, withdrawals };

  const currentDeposits = parseFloat(wallet.totalDeposits ?? '0');
  const currentWithdrawals = parseFloat(wallet.totalWithdrawals ?? '0');

  await db
    .update(wallets)
    .set({
      totalDeposits: (currentDeposits + deposits).toString(),
      totalWithdrawals: (currentWithdrawals + withdrawals).toString(),
      lastTransferSyncAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(wallets.id, wallet.id));

  return { deposits, withdrawals };
};

const readWindow = async (
  client: USDMClient,
  { start, end, maxPages }: { start: number; end: number; maxPages: number },
): Promise<{ records: IncomeHistoryRecord[]; pages: number; isComplete: boolean }> => {
  const records: IncomeHistoryRecord[] = [];
  let pageStart = start;

  for (let pages = 1; pages <= maxPages; pages += 1) {
    const batch = await getIncomeHistory(client, {
      startTime: pageStart,
      endTime: end,
      limit: PAGE_LIMIT,
    });
    records.push(...batch);

    const lastTime = batch.at(-1)?.time ?? pageStart;
    if (batch.length < PAGE_LIMIT || lastTime <= pageStart) return { records, pages, isComplete: true };
    pageStart = lastTime + 1;
  }

  return { records, pages: maxPages, isComplete: false };
};

const readIncomeSince = async (client: USDMClient, startTime: number, now: number): Promise<IncomeHistoryRecord[]> => {
  const records: IncomeHistoryRecord[] = [];
  let pagesLeft = MAX_PAGES_PER_SYNC;
  let start = Math.min(startTime, now);

  for (;;) {
    const end = Math.min(start + INCOME_SYNC.API_WINDOW_MS, now);
    const window = await readWindow(client, { start, end, maxPages: pagesLeft });
    records.push(...window.records);
    pagesLeft -= window.pages;
    if (!window.isComplete || end >= now) return records;
    start = end + 1;
  }
};

const takeOverSyntheticTransfers = async (walletId: string, records: IncomeHistoryRecord[]): Promise<ReadonlySet<number>> => {
  const takenOver = new Set<number>();
  for (const record of records) {
    if (record.incomeType !== 'TRANSFER') continue;
    const { tookOver } = await takeOverSyntheticTransferRow(walletId, record);
    if (tookOver) takenOver.add(record.tranId);
  }
  return takenOver;
};

const linkToExecutions = async (rows: InsertIncomeEventInput[]): Promise<number> => {
  let linked = 0;
  for (const { walletId, symbol, incomeType, incomeTime, binanceTranId } of rows) {
    if (!symbol) continue;
    const id = await linkIncomeToExecution({ walletId, symbol, incomeType, incomeTime, binanceTranId });
    if (id) linked++;
  }
  return linked;
};

export const syncWalletIncome = async (wallet: Wallet, options: SyncOptions = {}): Promise<WalletSyncResult> => {
  const result: WalletSyncResult = {
    walletId: wallet.id,
    walletName: wallet.name,
    fetched: 0,
    inserted: 0,
    linked: 0,
    totalDeposits: 0,
    totalWithdrawals: 0,
    errors: [],
  };

  if (isPaperWallet(wallet) || wallet.marketType !== 'FUTURES') return result;

  try {
    const lastSynced = options.startTime ?? (await getLastSyncedTime(wallet.id));
    const now = options.endTime ?? Date.now();
    const startTime = Math.max(lastSynced ? lastSynced - INCOME_SYNC.OVERLAP_MS : wallet.createdAt.getTime(), now - INCOME_SYNC.MAX_BACKFILL_MS);

    const records = await readIncomeSince(createBinanceFuturesClient(wallet), startTime, now);
    result.fetched = records.length;

    const skipTranIds = await takeOverSyntheticTransfers(wallet.id, records);
    const insertRows = toInsertRows(wallet, records);
    const insertedKeys = await insertIncomeEventsReturningKeys(insertRows);
    result.inserted = insertedKeys.length;

    const uncountedTransferTranIds = new Set(
      insertedKeys
        .filter((key) => key.incomeType === 'TRANSFER' && !skipTranIds.has(key.binanceTranId))
        .map((key) => key.binanceTranId),
    );
    const { deposits, withdrawals } = await updateTransferTotals(wallet, records, uncountedTransferTranIds);
    result.totalDeposits = deposits;
    result.totalWithdrawals = withdrawals;

    const linkedNow = await linkToExecutions(insertRows);
    result.linked = linkedNow + await linkEventsToTheTradesThatHeldThem(wallet.id);

    return result;
  } catch (error) {
    result.errors.push(serializeError(error));
    throw error;
  }
};

const syncAllWalletsIncome = async (options: SyncOptions = {}): Promise<WalletSyncResult[]> => {
  const liveWallets = await db
    .select()
    .from(wallets)
    .where(eq(wallets.marketType, 'FUTURES'));

  const realWallets = liveWallets.filter((w) => !isPaperWallet(w));

  const results: WalletSyncResult[] = [];
  for (const wallet of realWallets) {
    try {
      results.push(await syncWalletIncome(wallet, options));
    } catch (error) {
      logger.error(
        { walletId: wallet.id, error: serializeError(error) },
        '[IncomeSync] Failed to sync wallet',
      );
      results.push({
        walletId: wallet.id,
        walletName: wallet.name,
        fetched: 0,
        inserted: 0,
        linked: 0,
        totalDeposits: 0,
        totalWithdrawals: 0,
        errors: [serializeError(error)],
      });
    }
  }

  const totalInserted = results.reduce((sum, r) => sum + r.inserted, 0);
  const totalLinked = results.reduce((sum, r) => sum + r.linked, 0);

  logger.info(
    {
      walletsProcessed: results.length,
      totalInserted,
      totalLinked,
    },
    '[IncomeSync] Sync cycle complete',
  );

  return results;
};

let syncRunning = false;

export interface StartIncomeSyncOptions {
  delayFirstSync?: number;
}

export const startIncomeSync = (options: StartIncomeSyncOptions = {}): void => {
  if (syncRunning) return;
  syncRunning = true;

  if (options.delayFirstSync) {
    setTimeout(() => void syncAllWalletsIncome(), options.delayFirstSync);
  } else {
    void syncAllWalletsIncome();
  }
  setInterval(() => void syncAllWalletsIncome(), INCOME_SYNC.INTERVAL_MS);

  logger.trace('[IncomeSync] Started');
};

