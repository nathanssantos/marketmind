import type { MarketType } from '@marketmind/types';
import { TRPCError } from '@trpc/server';
import type { USDMClient } from 'binance';
import type { WalletRecord } from '../database/walletQueries';
import { createBinanceFuturesClient, getConfiguredLeverage, LeverageUnavailableError } from '../binance/binance-futures-client';
import { createBinanceClient, isPaperWallet } from '../binance/binance-client';
import { guardBinanceCall } from '../binance/binance-api-cache';
import { getMinNotionalFilterService } from '../auto-trading/min-notional-filter';
import { formatQuantityForBinance } from '../../utils/formatters';
import { logger } from '../../logging/logger';

export interface CalculateQtyInput {
  wallet: WalletRecord;
  symbol: string;
  marketType: MarketType;
  percent: number;
  price: number;
}

export interface CalculateQtyResult {
  quantity: string;
  notional: number;
  marginUsed: number;
  leverage: number;
  balance: number;
}

export const MIN_NOTIONAL_OF_AN_UNLISTED_SYMBOL = 5;

interface BuyingPower {
  balance: number;
  leverage: number;
}

const readLeverageToSize = async (client: USDMClient, symbol: string, walletId: string): Promise<number> => {
  try {
    return await getConfiguredLeverage(client, symbol);
  } catch (error) {
    if (!(error instanceof LeverageUnavailableError)) throw error;

    logger.error({ symbol, walletId }, 'Refusing to size order — leverage unavailable for symbol');
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message: `Could not read leverage for ${symbol}. Open the leverage popover to set it explicitly, then retry.`,
    });
  }
};

const availableBalanceOf = ({ availableBalance }: { availableBalance?: number | string }): number =>
  parseFloat(String(availableBalance ?? '0'));

const freeUsdtOf = ({ balances }: { balances?: { asset: string; free: number | string }[] }): number => {
  const usdt = balances?.find((b) => b.asset === 'USDT');
  return usdt?.free ? parseFloat(String(usdt.free)) : 0;
};

const readFuturesBuyingPower = async (wallet: WalletRecord, symbol: string): Promise<BuyingPower> => {
  const client = createBinanceFuturesClient(wallet);
  const balance = availableBalanceOf(await guardBinanceCall(() => client.getAccountInformationV3()));
  if (balance <= 0) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: `No available balance on wallet ${wallet.name}.`,
    });
  }

  return { balance, leverage: await readLeverageToSize(client, symbol, wallet.id) };
};

const readSpotBuyingPower = async (wallet: WalletRecord): Promise<BuyingPower> => {
  const client = createBinanceClient(wallet);
  return { balance: freeUsdtOf(await guardBinanceCall(() => client.getAccountInformation())), leverage: 1 };
};

const readBuyingPower = async (wallet: WalletRecord, symbol: string, marketType: MarketType): Promise<BuyingPower> => {
  if (isPaperWallet(wallet)) return { balance: parseFloat(wallet.currentBalance ?? '0'), leverage: 1 };
  return marketType === 'FUTURES' ? readFuturesBuyingPower(wallet, symbol) : readSpotBuyingPower(wallet);
};

export async function calculateQtyFromPercent(input: CalculateQtyInput): Promise<CalculateQtyResult> {
  const { wallet, symbol, marketType, percent, price } = input;

  if (percent <= 0 || percent > 100) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: `Invalid percent: ${percent}. Must be between 0 and 100.`,
    });
  }

  if (price <= 0) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: `Invalid price: ${price}. Must be positive.`,
    });
  }

  const pct = percent / 100;
  const filtersMap = await getMinNotionalFilterService().getSymbolFilters(marketType);
  const filters = filtersMap.get(symbol);
  const stepSize = filters?.stepSize.toString();

  const { balance, leverage } = await readBuyingPower(wallet, symbol, marketType);

  const marginPower = balance * leverage;
  const rawQty = (marginPower * pct) / price;
  const quantity = formatQuantityForBinance(rawQty, stepSize);
  const qtyNum = parseFloat(quantity);
  const notional = qtyNum * price;
  const marginUsed = notional / leverage;

  const minNotional = filters?.minNotional ?? MIN_NOTIONAL_OF_AN_UNLISTED_SYMBOL;
  if (notional < minNotional) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: `Order notional ($${notional.toFixed(2)}) is below minimum $${minNotional} for ${symbol}. Increase position size % or deposit more funds.`,
    });
  }

  return { quantity, notional, marginUsed, leverage, balance };
}
