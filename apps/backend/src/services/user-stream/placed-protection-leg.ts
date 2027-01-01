import type { TradeExecution, Wallet } from '../../db/schema';
import type { ProtectionOrderField } from '../executions/execution-manager';
import { discardPlacedOrder, type ProtectionOrderResult } from '../protection/protection-orders';
import type { ProtectionLeg } from '../trading/entry-protection';
import type { PlacedLeg } from './protection-link-write';
import type { LinkedOrder } from './protection-orders-in-place';

type LinkColumns = Pick<TradeExecution, 'stopLossAlgoId' | 'stopLossOrderId' | 'takeProfitAlgoId' | 'takeProfitOrderId'>;

interface LegToLink {
  wallet: Wallet;
  execution: LinkColumns & Pick<TradeExecution, 'id' | 'symbol' | 'marketType'>;
  field: ProtectionOrderField;
  result: ProtectionOrderResult;
  update?: Partial<TradeExecution>;
}

const LEG_OF_FIELD: Record<ProtectionOrderField, ProtectionLeg> = { stopLoss: 'STOP_LOSS', takeProfit: 'TAKE_PROFIT' };

export const linkedOrderOf = (execution: LinkColumns, field: ProtectionOrderField): LinkedOrder =>
  field === 'stopLoss'
    ? { algoId: execution.stopLossAlgoId, orderId: execution.stopLossOrderId }
    : { algoId: execution.takeProfitAlgoId, orderId: execution.takeProfitOrderId };

const linkUpdateOf = (field: ProtectionOrderField, { algoId, orderId }: LinkedOrder, isAlgo: boolean): Partial<TradeExecution> =>
  field === 'stopLoss'
    ? { stopLossAlgoId: algoId, stopLossOrderId: orderId, stopLossIsAlgo: isAlgo }
    : { takeProfitAlgoId: algoId, takeProfitOrderId: orderId, takeProfitIsAlgo: isAlgo };

export const placedLegOf = ({ wallet, execution, field, result, update = {} }: LegToLink): PlacedLeg => {
  const placed: LinkedOrder = { algoId: result.algoId ?? null, orderId: result.orderId ?? null };
  return {
    field,
    replaced: linkedOrderOf(execution, field),
    placed,
    update: { ...linkUpdateOf(field, placed, result.isAlgoOrder), ...update },
    discard: () =>
      discardPlacedOrder({
        wallet,
        symbol: execution.symbol,
        marketType: execution.marketType ?? 'FUTURES',
        leg: LEG_OF_FIELD[field],
        triggerPrice: result.triggerPrice,
        executionId: execution.id,
        ...placed,
      }),
  };
};
