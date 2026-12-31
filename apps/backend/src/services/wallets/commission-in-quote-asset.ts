import type { MainClient, USDMClient } from 'binance';
import type { TradeExecution } from '../../db/schema';
import { guardBinanceCall } from '../binance/binance-api-cache';
import { logger, serializeError } from '../../logging/logger';

export type PriceClient = Pick<USDMClient | MainClient, 'getKlines'>;

export interface Fee {
  amount: number;
  asset?: string | null;
}

export interface PaidCommission extends Fee {
  time: number;
}

export interface CommissionInQuoteAsset {
  amount: number;
  asset: string;
  unconverted: Fee | null;
}

const DISCOUNT_ASSET = 'BNB';
const DEFAULT_QUOTE_ASSET = 'USDT';
const FUTURES_QUOTE_ASSETS = [DEFAULT_QUOTE_ASSET, 'USDC', 'BTC'] as const;
const DELIVERY_DATE_SEPARATOR = '_';
const CANDLE_MS = 60_000;
const STORED_FEE_PRECISION = 0.00000001;
export const PRICE_READ_TIMEOUT_MS = 2_000;
export const PRICE_RETRY_AFTER_FAILURE_MS = 60_000;
const MAX_PRICES_KEPT = 2_000;

const closeByCandle = new Map<string, number>();
const readByCandle = new Map<string, Promise<number | null>>();
const failedAtByCandle = new Map<string, number>();

const keepWithinLimit = <Value>(entries: Map<string, Value>): void => {
  if (entries.size <= MAX_PRICES_KEPT) return;
  const [oldest] = entries.keys();
  if (oldest !== undefined) entries.delete(oldest);
};

export const forgetCommissionPrices = (): void => {
  closeByCandle.clear();
  readByCandle.clear();
  failedAtByCandle.clear();
};

export const quoteAssetOfFuturesSymbol = (symbol: string): string => {
  const [pair = symbol] = symbol.split(DELIVERY_DATE_SEPARATOR);
  return FUTURES_QUOTE_ASSETS.find((asset) => pair.endsWith(asset)) ?? DEFAULT_QUOTE_ASSET;
};

const rejectAfter = (milliseconds: number): { rejection: Promise<never>; cancel: () => void } => {
  let timer: ReturnType<typeof setTimeout>;
  const rejection = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`No answer in ${milliseconds} ms`)), milliseconds);
  });
  return { rejection, cancel: () => clearTimeout(timer) };
};

export const answerWithin = async <Value>(milliseconds: number, reading: Promise<Value>): Promise<Value> => {
  const timeout = rejectAfter(milliseconds);
  try {
    return await Promise.race([reading, timeout.rejection]);
  } finally {
    timeout.cancel();
  }
};

const readClose = async (client: PriceClient, pair: string, openTime: number): Promise<number | null> => {
  try {
    const candles = await answerWithin(
      PRICE_READ_TIMEOUT_MS,
      guardBinanceCall(() => client.getKlines({ symbol: pair, interval: '1m', startTime: openTime, limit: 1 })),
    );
    const candle = candles.find(([candleOpenTime]) => Number(candleOpenTime) === openTime);
    const close = parseFloat(String(candle?.[4] ?? ''));
    return close > 0 ? close : null;
  } catch (error) {
    logger.warn({ pair, openTime, error: serializeError(error) }, '[Commission] Price of the fill minute could not be read');
    return null;
  }
};

const readCloseOnce = async (client: PriceClient, pair: string, time: number): Promise<number | null> => {
  const openTime = Math.floor(time / CANDLE_MS) * CANDLE_MS;
  const key = `${pair}:${openTime}`;
  const known = closeByCandle.get(key);
  if (known !== undefined) return known;

  const failedAt = failedAtByCandle.get(key);
  if (failedAt !== undefined && Date.now() - failedAt < PRICE_RETRY_AFTER_FAILURE_MS) return null;

  const reading = readByCandle.get(key) ?? readClose(client, pair, openTime);
  readByCandle.set(key, reading);
  const close = await reading;
  readByCandle.delete(key);

  if (close === null) {
    failedAtByCandle.set(key, Date.now());
    keepWithinLimit(failedAtByCandle);
    return null;
  }
  failedAtByCandle.delete(key);
  if (Date.now() >= openTime + CANDLE_MS) {
    closeByCandle.set(key, close);
    keepWithinLimit(closeByCandle);
  }
  return close;
};

export const feeInQuoteAsset = (symbol: string, { amount, asset }: Fee): number => {
  const quoteAsset = quoteAssetOfFuturesSymbol(symbol);
  if (!asset || asset === quoteAsset || amount === 0) return amount;

  logger.warn({ symbol, amount, asset, quoteAsset }, '[Commission] Fee left out: it is stored in another asset than the quote asset of the symbol');
  return 0;
};

export interface FeeAsPaid {
  inBnb: number;
  withoutConversion: number;
}

export const describeFeeAsPaid = (commissions: readonly Fee[]): FeeAsPaid => ({
  inBnb: commissions.reduce((total, { amount, asset }) => total + (asset === DISCOUNT_ASSET ? amount : 0), 0),
  withoutConversion: commissions.reduce((total, { amount }) => total + amount, 0),
});

export const isStoredWithoutConversion = (storedFee: number, feeAsPaid: FeeAsPaid): boolean =>
  storedFee <= feeAsPaid.inBnb + STORED_FEE_PRECISION
  || Math.abs(storedFee - feeAsPaid.withoutConversion) <= STORED_FEE_PRECISION;

export const storedEntryFeeInQuoteAsset = ({ symbol, entryFee, commissionAsset }: Pick<TradeExecution, 'symbol' | 'entryFee' | 'commissionAsset'>): number =>
  feeInQuoteAsset(symbol, { amount: parseFloat(entryFee ?? '0'), asset: commissionAsset });

export const sumCommissionsAsPaid = (symbol: string, commissions: readonly Fee[]): { amount: number; asset: string } => {
  const quoteAsset = quoteAssetOfFuturesSymbol(symbol);
  const paid = commissions.filter((commission) => commission.amount !== 0);
  const asset = paid.find((commission) => commission.asset && commission.asset !== quoteAsset)?.asset ?? quoteAsset;
  const amount = paid
    .filter((commission) => (commission.asset ?? quoteAsset) === asset)
    .reduce((total, commission) => total + commission.amount, 0);
  return { amount, asset };
};

export const sumCommissionsInQuoteAsset = async ({ client, symbol, commissions }: {
  client: PriceClient;
  symbol: string;
  commissions: readonly PaidCommission[];
}): Promise<CommissionInQuoteAsset> => {
  const quoteAsset = quoteAssetOfFuturesSymbol(symbol);
  const unconverted: PaidCommission[] = [];
  let amount = 0;

  for (const commission of commissions) {
    if (commission.amount === 0) continue;
    if (!commission.asset || commission.asset === quoteAsset) {
      amount += commission.amount;
      continue;
    }

    const price = commission.asset === DISCOUNT_ASSET
      ? await readCloseOnce(client, `${DISCOUNT_ASSET}${quoteAsset}`, commission.time)
      : null;
    if (price === null) {
      unconverted.push(commission);
      logger.warn({ symbol, ...commission, quoteAsset }, '[Commission] Fee could not be converted to the quote asset of the symbol');
      continue;
    }
    amount += commission.amount * price;
  }

  return { amount, asset: quoteAsset, unconverted: unconverted.length > 0 ? sumCommissionsAsPaid(symbol, unconverted) : null };
};

export const convertStoredEntryFee = async (
  client: PriceClient | undefined,
  execution: Pick<TradeExecution, 'symbol' | 'entryFee' | 'commissionAsset' | 'openedAt'>,
): Promise<number> => {
  if (!client) return storedEntryFeeInQuoteAsset(execution);
  const { symbol, entryFee, commissionAsset, openedAt } = execution;
  const commissions = [{ amount: parseFloat(entryFee ?? '0'), asset: commissionAsset, time: openedAt.getTime() }];
  return (await sumCommissionsInQuoteAsset({ client, symbol, commissions })).amount;
};
