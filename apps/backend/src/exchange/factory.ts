import type { Wallet } from '../db/schema';
import { decryptApiKey } from '../services/account/encryption';
import { getWalletType } from '../services/binance/binance-client';
import { BinanceFuturesExchangeClient, BinanceSpotExchangeClient } from './binance';
import type { IExchangeFuturesClient } from './futures-client';
import type { IExchangeSpotClient } from './spot-client';
import type { ExchangeCredentials } from './types';

const credentialsOf = (wallet: Wallet): ExchangeCredentials => {
  const walletType = getWalletType(wallet);
  if (walletType === 'paper') throw new Error('Paper wallets cannot execute real exchange orders');

  return {
    apiKey: decryptApiKey(wallet.apiKeyEncrypted),
    apiSecret: decryptApiKey(wallet.apiSecretEncrypted),
    testnet: walletType === 'testnet',
  };
};

export const getFuturesClient = (wallet: Wallet): IExchangeFuturesClient => new BinanceFuturesExchangeClient(credentialsOf(wallet));

export const getSpotClient = (wallet: Wallet): IExchangeSpotClient => new BinanceSpotExchangeClient(credentialsOf(wallet));
