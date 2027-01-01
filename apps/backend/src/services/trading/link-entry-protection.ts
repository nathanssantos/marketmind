import { NO_PROTECTION_ORDERS } from '../executions/no-protection-orders';
import type { TradeExecution, Wallet } from '../../db/schema';
import type { ProtectionOrderField } from '../executions/execution-manager';
import { placedLegOf } from '../user-stream/placed-protection-leg';
import { linkPlacedLegs } from '../user-stream/protection-link-write';
import type { EntryProtectionResult } from './entry-protection';

interface NewEntryProtection {
  wallet: Wallet;
  entry: Pick<TradeExecution, 'id' | 'symbol' | 'marketType'>;
  stopLoss?: string;
  takeProfit?: string;
  protection: EntryProtectionResult;
}

export const linkProtectionOfNewEntry = async ({ wallet, entry, stopLoss, takeProfit, protection }: NewEntryProtection): Promise<ProtectionOrderField[]> => {
  const execution = { ...entry, ...NO_PROTECTION_ORDERS };
  const { missed } = await linkPlacedLegs({
    executionId: entry.id,
    symbol: entry.symbol,
    legs: [
      ...(stopLoss === undefined ? [] : [placedLegOf({
        wallet,
        execution,
        field: 'stopLoss',
        result: { algoId: protection.stopLossAlgoId, orderId: protection.stopLossOrderId, isAlgoOrder: protection.stopLossIsAlgo, triggerPrice: stopLoss },
        update: { stopLoss, originalStopLoss: stopLoss },
      })]),
      ...(takeProfit === undefined ? [] : [placedLegOf({
        wallet,
        execution,
        field: 'takeProfit',
        result: { algoId: protection.takeProfitAlgoId, orderId: protection.takeProfitOrderId, isAlgoOrder: protection.takeProfitIsAlgo, triggerPrice: takeProfit },
        update: { takeProfit },
      })]),
    ],
  });
  return missed;
};
