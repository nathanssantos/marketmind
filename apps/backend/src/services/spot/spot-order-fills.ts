import type { MainClient, RawAccountTrade, SpotOrder } from 'binance';
import { roundToDecimals } from '../../utils/formatters';
import { guardBinanceCall } from '../binance/binance-api-cache';
import { withinReadLimit } from '../binance/bounded-exchange-call';
import { sumCommissionsInQuoteAsset, type PaidCommission } from '../wallets/commission-in-quote-asset';

const FILL_READS = { MAX_ATTEMPTS: 4, RETRY_DELAY_MS: 300 } as const;

export interface SpotFills {
  quantity: number;
  averagePrice: number;
  feeInBaseAsset: number;
  feeInQuoteAsset: number;
}

export interface SpotOrderOnTheExchange {
  order: SpotOrder;
  trades: RawAccountTrade[];
  areAllTradesRead: boolean;
}

interface OrderLookup {
  client: MainClient;
  symbol: string;
  orderId: string;
}

export const quantityOf = (trades: RawAccountTrade[]): number => roundToDecimals(trades.reduce((total, { qty }) => total + Number(qty), 0));

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const readOnce = async ({ client, symbol, orderId }: OrderLookup): Promise<SpotOrderOnTheExchange> => {
  const lookup = { symbol, orderId: Number(orderId) };
  const order = await withinReadLimit(guardBinanceCall(() => client.getOrder(lookup)));
  const executedQuantity = Number(order.executedQty);
  if (executedQuantity === 0) return { order, trades: [], areAllTradesRead: true };

  const trades = await withinReadLimit(guardBinanceCall(() => client.getAccountTradeList(lookup)));
  return { order, trades: [...trades].sort((one, other) => one.id - other.id), areAllTradesRead: quantityOf(trades) >= executedQuantity };
};

export const readSpotOrder = async (lookup: OrderLookup): Promise<SpotOrderOnTheExchange> => {
  let read = await readOnce(lookup);
  for (let attempt = 1; attempt < FILL_READS.MAX_ATTEMPTS && !read.areAllTradesRead; attempt += 1) {
    await wait(FILL_READS.RETRY_DELAY_MS);
    read = await readOnce(lookup);
  }
  return read;
};

export const sumSpotFills = async (client: MainClient, symbol: string, trades: RawAccountTrade[]): Promise<SpotFills> => {
  const quantity = quantityOf(trades);
  const quoteQuantity = trades.reduce((total, { quoteQty }) => total + Number(quoteQty), 0);
  const paidInAnotherAsset: PaidCommission[] = [];
  let feeInBaseAsset = 0;
  let feeInQuoteAsset = 0;

  for (const { commission, commissionAsset, price, time } of trades) {
    const amount = Number(commission);
    if (symbol.startsWith(commissionAsset)) {
      feeInBaseAsset += amount;
      feeInQuoteAsset += amount * Number(price);
    } else if (symbol.endsWith(commissionAsset)) feeInQuoteAsset += amount;
    else paidInAnotherAsset.push({ amount, asset: commissionAsset, time });
  }

  const converted = await sumCommissionsInQuoteAsset({ client, symbol, commissions: paidInAnotherAsset });
  return {
    quantity,
    averagePrice: quantity > 0 ? quoteQuantity / quantity : 0,
    feeInBaseAsset,
    feeInQuoteAsset: feeInQuoteAsset + converted.amount,
  };
};
