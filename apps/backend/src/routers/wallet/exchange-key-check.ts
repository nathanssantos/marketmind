import type { Wallet } from '../../db/schema';
import { guardBinanceCall } from '../../services/binance/binance-api-cache';
import { createBinanceClient, createBinanceFuturesClient } from '../../services/binance/binance-client';
import { isApiKeyRefused } from '../../services/binance/binance-errors';
import { logger } from '../../logging/logger';
import { serializeError } from '../../utils/errors';

export const KEY_CHECK_TIMEOUT_MS = 5_000;

const readAccountOf = (wallet: Wallet): Promise<unknown> =>
  wallet.marketType === 'SPOT'
    ? createBinanceClient(wallet).getAccountInformation()
    : createBinanceFuturesClient(wallet).getAccountInformationV3();

const readAccountInTime = async (wallet: Wallet): Promise<void> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Exchange key check timed out')), KEY_CHECK_TIMEOUT_MS);
  });

  try {
    await Promise.race([guardBinanceCall(() => readAccountOf(wallet)), timeout]);
  } finally {
    clearTimeout(timer);
  }
};

export const doesExchangeRefuseKeyOf = async (wallet: Wallet): Promise<boolean> => {
  if (wallet.exchange === 'INTERACTIVE_BROKERS') return false;

  try {
    await readAccountInTime(wallet);
    return false;
  } catch (error) {
    const isRefused = isApiKeyRefused(error);
    logger.warn({ walletId: wallet.id, isRefused, error: serializeError(error) }, 'Exchange key check failed before a wallet deletion');
    return isRefused;
  }
};
