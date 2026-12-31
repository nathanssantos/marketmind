import type { LogParams } from 'binance';
import { MainClient, USDMClient } from 'binance';
import type { WalletType } from '@marketmind/types';
import { decryptApiKey } from '../account/encryption';
import type { Wallet } from '../../db/schema';
import { applyBinanceTimeOffset } from './binance-time-sync';

export type { WalletType };

interface AuthedClientOptions {
  api_key: string;
  api_secret: string;
  testnet: boolean;
  disableTimeSync: true;
}

export interface BinanceCredentials {
  apiKey: string;
  apiSecret: string;
  testnet: boolean;
}

const buildAuthedOptions = (wallet: Wallet, action: string): AuthedClientOptions => {
  const walletType = getWalletType(wallet);
  if (walletType === 'paper') {
    throw new Error(`Paper wallets cannot ${action} on Binance`);
  }
  return {
    api_key: decryptApiKey(wallet.apiKeyEncrypted),
    api_secret: decryptApiKey(wallet.apiSecretEncrypted),
    testnet: walletType === 'testnet',
    disableTimeSync: true,
  };
};

const credentialOptions = (creds: BinanceCredentials): AuthedClientOptions => ({
  api_key: creds.apiKey,
  api_secret: creds.apiSecret,
  testnet: creds.testnet,
  disableTimeSync: true,
});

const noop = (): void => {};

export const silentWsLogger = {
  silly: noop,
  debug: noop,
  notice: noop,
  info: noop,
  warning: noop,
  error: noop,
  trace: noop,
} satisfies LogParams & { trace: () => void };

export function isPaperWallet(wallet: Wallet): boolean {
  return wallet.walletType === 'paper' || wallet.apiKeyEncrypted === 'paper-trading';
}

export function getWalletType(wallet: Wallet): WalletType {
  if (wallet.walletType) return wallet.walletType;
  if (wallet.apiKeyEncrypted === 'paper-trading') return 'paper';
  return 'live';
}

export function createBinanceClient(wallet: Wallet): MainClient {
  const client = new MainClient(buildAuthedOptions(wallet, 'execute real orders'));
  applyBinanceTimeOffset(client);
  return client;
}

export function createBinanceFuturesClient(wallet: Wallet): USDMClient {
  const client = new USDMClient(buildAuthedOptions(wallet, 'execute real orders'));
  applyBinanceTimeOffset(client);
  return client;
}

export function createBinanceSpotClientFromCredentials(creds: BinanceCredentials): MainClient {
  const client = new MainClient(credentialOptions(creds));
  applyBinanceTimeOffset(client);
  return client;
}

export function createBinanceFuturesClientFromCredentials(creds: BinanceCredentials): USDMClient {
  const client = new USDMClient(credentialOptions(creds));
  applyBinanceTimeOffset(client);
  return client;
}

export function createBinanceClientForPrices(): MainClient {
  const client = new MainClient({ disableTimeSync: true });
  applyBinanceTimeOffset(client);
  return client;
}

export function createBinanceFuturesClientForPrices(): USDMClient {
  const client = new USDMClient({ disableTimeSync: true });
  applyBinanceTimeOffset(client);
  return client;
}
