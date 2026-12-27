import type { USDMClient } from 'binance';
import { roundToDecimals } from '../../utils/formatters';
import { getPosition } from '../binance-futures-client';
import { logger, serializeError } from '../logger';
import { sizeOnSide, stopWaitingForReport, type PositionReport, type TrackedFill } from './fill-reports';
import type { ExitFillOnSide, EntryOnSide } from './exit-fill-shares';

const READ_ATTEMPTS = 4;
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

const addsUpWithTheStoredSize = (report: PositionReport, { execution, otherEntriesOnSide, filledQuantity, trackedFill }: FillToResolve): boolean => {
  if (report.change !== null || otherEntriesOnSide.length > 0) return true;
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

const resolvePosition = async (fill: FillToResolve): Promise<PositionAfterFill | null> => {
  const { apiClient, walletId, symbol } = fill;
  for (let attempt = 1; attempt <= READ_ATTEMPTS; attempt += 1) {
    const reported = reportOfTheFill(fill);
    if (reported) return reported;

    if (apiClient) {
      try {
        const position = await getPosition(apiClient, symbol);
        return reportOfTheFill(fill) ?? {
          positionAmt: position ? parseFloat(position.positionAmt) : 0,
          entryPrice: position ? parseFloat(position.entryPrice) : 0,
          isExactlyAtTheFill: false,
        };
      } catch (error) {
        logger.warn({ walletId, symbol, attempt, error: serializeError(error) }, '[FuturesUserStream] Position not read after an exit fill');
      }
    }

    if (attempt < READ_ATTEMPTS) await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
  }
  return reportOfTheFill(fill);
};

export const readPositionAfterFill = async (fill: FillToResolve): Promise<PositionAfterFill | null> => {
  try {
    return await resolvePosition(fill);
  } finally {
    if (fill.trackedFill) stopWaitingForReport(fill.trackedFill);
  }
};
