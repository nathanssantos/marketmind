import type { Order } from '@marketmind/types';
import { getFeeRateForVipLevel } from '@marketmind/types';
import { calculatePnl } from '@marketmind/utils';
import { isEntryFeeInQuoteAsset } from '@renderer/components/Trading/entryFeeInQuoteAsset';
import { getOrderPrice, getOrderQuantity, isOrderLong } from '@marketmind/utils';
import type { BackendExecution } from './orderLineTypes';

const PUBLISHED_VIP_LEVEL = 0;

type OrderWithCosts = Order & { leverage?: number; accumulatedFunding?: string };

export const costsOfExecution = (execution: BackendExecution): Pick<OrderWithCosts, 'entryFee' | 'accumulatedFunding' | 'marketType'> => ({
  entryFee: execution.entryFee && isEntryFeeInQuoteAsset(execution) ? execution.entryFee : undefined,
  accumulatedFunding: execution.accumulatedFunding ?? undefined,
  marketType: execution.marketType ?? undefined,
});

export const netPercentAtPrice = (orders: Order[], exitPrice: number): number => {
  let netPnl = 0;
  let margin = 0;

  for (const order of orders as OrderWithCosts[]) {
    const entryPrice = getOrderPrice(order);
    const quantity = getOrderQuantity(order);
    const marketType = order.marketType ?? 'FUTURES';
    const takerRate = getFeeRateForVipLevel(marketType, PUBLISHED_VIP_LEVEL, 'TAKER');
    const paidEntryFee = Number(order.entryFee ?? 0);
    const result = calculatePnl({
      entryPrice,
      exitPrice,
      quantity,
      side: isOrderLong(order) ? 'LONG' : 'SHORT',
      marketType,
      leverage: order.leverage ?? 1,
      accumulatedFunding: Number(order.accumulatedFunding ?? 0),
      entryFee: paidEntryFee > 0 ? paidEntryFee : entryPrice * quantity * takerRate,
      exitFee: exitPrice * quantity * takerRate,
    });
    netPnl += result.netPnl;
    margin += result.marginValue;
  }

  return margin > 0 ? (netPnl / margin) * 100 : 0;
};

export const formatSignedPercent = (percent: number): string => `${percent >= 0 ? '+' : ''}${percent.toFixed(2)}%`;
