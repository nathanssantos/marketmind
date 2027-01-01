import { eq } from 'drizzle-orm';
import { TIME_MS } from '../../constants';
import { db } from '../../db';
import { type TradeExecution, tradeExecutions } from '../../db/schema';
import { buildTrailingStopWithoutStopToast } from '../user-stream/emit-position-toast';
import { getWebSocketService } from '../websocket';

export const MISSING_STOP_SETTLE_MS = TIME_MS.MINUTE;

interface MissingStop {
  since: number;
  announced: boolean;
}

const missingStops = new Map<string, MissingStop>();

export const hasStopOrder = ({ stopLossAlgoId, stopLossOrderId }: Pick<TradeExecution, 'stopLossAlgoId' | 'stopLossOrderId'>): boolean =>
  Boolean(stopLossAlgoId ?? stopLossOrderId);

export const forgetMissingStopsNowInPlace = (executions: TradeExecution[]): void => {
  for (const execution of executions) {
    if (hasStopOrder(execution)) missingStops.delete(execution.id);
  }
};

const isStillOpenWithoutStopOrder = async (executionId: string): Promise<boolean> => {
  const [row] = await db.select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId)).limit(1);
  return row?.status === 'open' && row.exitReason === null && !hasStopOrder(row);
};

export const warnOnceOfAMissingStop = async ({ id, walletId, symbol }: TradeExecution): Promise<void> => {
  const missing = missingStops.get(id);
  if (!missing) {
    missingStops.set(id, { since: Date.now(), announced: false });
    return;
  }
  if (missing.announced || Date.now() - missing.since < MISSING_STOP_SETTLE_MS) return;
  if (!(await isStillOpenWithoutStopOrder(id))) return;
  missing.announced = true;
  getWebSocketService()?.emitNotification(walletId, buildTrailingStopWithoutStopToast(symbol));
};
