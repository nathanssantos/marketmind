import { sleep } from '@marketmind/utils';
import type { USDMClient } from 'binance';
import { roundToDecimals } from '../../utils/formatters';
import { getPosition } from '../binance/binance-futures-client';
import { logger, serializeError } from '../../logging/logger';
import { sizeOnSide, stopWaitingForReport, type PositionReport, type TrackedFill } from './fill-reports';
import type { ExitFillOnSide, EntryOnSide } from './exit-fill-shares';

const READ_ATTEMPTS = 4;
const READ_ATTEMPTS_WHILE_THE_FILL_IS_NOT_SEEN = 13;
const RETRY_DELAY_MS = 500;

export interface PositionAfterFill {
  positionAmt: number;
  entryPrice: number;
  isExactlyAtTheFill: boolean;
}

interface FillToResolve extends Omit<ExitFillOnSide<EntryOnSide>, 'position'> {
  apiClient: USDMClient | undefined;
  walletId: string;
  symbol: string;
  trackedFill: TrackedFill | undefined;
}

const addsUpWithTheStoredSize = (report: PositionReport, { execution, otherEntriesOnSide, filledQuantity, closesTheWholeEntry, trackedFill }: FillToResolve): boolean => {
  if (report.change !== null || otherEntriesOnSide.length > 0 || closesTheWholeEntry) return true;
  const sizeLeft = sizeOnSide(report.positionAmt, execution.side);
  if (sizeLeft === 0) return true;
  const stored = roundToDecimals(parseFloat(execution.quantity));
  return [0, Math.abs(trackedFill?.change ?? 0), filledQuantity].some((closed) => roundToDecimals(sizeLeft + closed) === stored);
};

const reportOfTheFill = (fill: FillToResolve): PositionAfterFill | null => {
  const report = fill.trackedFill?.report;
  if (!report || !addsUpWithTheStoredSize(report, fill)) return null;
  return { positionAmt: report.positionAmt, entryPrice: report.entryPrice, isExactlyAtTheFill: true };
};

const storedSizeOf = ({ execution }: FillToResolve): number => roundToDecimals(parseFloat(execution.quantity));

const isExplainedByTheFill = (sizeLeft: number, fill: FillToResolve): boolean => {
  if (sizeLeft === 0 || fill.otherEntriesOnSide.length > 0) return true;
  return [fill.filledQuantity, Math.abs(fill.trackedFill?.change ?? fill.filledQuantity)]
    .some((closed) => roundToDecimals(sizeLeft + closed) === storedSizeOf(fill));
};

interface PositionReading {
  position: PositionAfterFill;
  isExplained: boolean;
  isFillUnseen: boolean;
  isWholeExitUnseen: boolean;
}

const readPosition = async (fill: FillToResolve, attempt: number): Promise<PositionReading | null> => {
  const { apiClient, walletId, symbol, execution, filledQuantity } = fill;
  if (!apiClient) return null;
  try {
    const onTheExchange = await getPosition(apiClient, symbol);
    const position: PositionAfterFill = {
      positionAmt: onTheExchange ? parseFloat(onTheExchange.positionAmt) : 0,
      entryPrice: onTheExchange ? parseFloat(onTheExchange.entryPrice) : 0,
      isExactlyAtTheFill: false,
    };
    const sizeLeft = sizeOnSide(position.positionAmt, execution.side);
    const storedSize = storedSizeOf(fill);
    const isFillUnseen = sizeLeft >= storedSize;
    return {
      position,
      isExplained: isExplainedByTheFill(sizeLeft, fill),
      isFillUnseen,
      isWholeExitUnseen: isFillUnseen && filledQuantity >= storedSize,
    };
  } catch (error) {
    logger.warn({ walletId, symbol, attempt, error: serializeError(error) }, '[FuturesUserStream] Position not read after an exit fill');
    return null;
  }
};

const resolvePosition = async (fill: FillToResolve): Promise<PositionAfterFill | null> => {
  let lastReading: PositionReading | null = null;
  let attemptsAllowed = READ_ATTEMPTS;
  for (let attempt = 1; attempt <= attemptsAllowed; attempt += 1) {
    const reported = reportOfTheFill(fill);
    if (reported) return reported;

    const reading = await readPosition(fill, attempt);
    if (reading?.isExplained) return reportOfTheFill(fill) ?? reading.position;
    if (reading) {
      lastReading = reading;
      attemptsAllowed = reading.isFillUnseen ? READ_ATTEMPTS_WHILE_THE_FILL_IS_NOT_SEEN : READ_ATTEMPTS;
    }

    if (attempt < attemptsAllowed) await sleep(RETRY_DELAY_MS);
  }
  const reportedMeanwhile = reportOfTheFill(fill);
  if (reportedMeanwhile) return reportedMeanwhile;
  return lastReading && !lastReading.isWholeExitUnseen ? lastReading.position : null;
};

export const readPositionAfterFill = async (fill: FillToResolve): Promise<PositionAfterFill | null> => {
  try {
    return await resolvePosition(fill);
  } finally {
    if (fill.trackedFill) stopWaitingForReport(fill.trackedFill);
  }
};
