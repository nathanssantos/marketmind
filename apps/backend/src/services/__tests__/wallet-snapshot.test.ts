import { describe, expect, it } from 'vitest';
import type { Wallet } from '../../db/schema';
import { isLiveBinanceFuturesWallet } from '../wallets/wallet-snapshot';

const walletWith = (overrides: Partial<Wallet>): Wallet => ({
  id: 'wallet-1',
  userId: 'user-1',
  name: 'Wallet',
  walletType: 'live',
  marketType: 'FUTURES',
  apiKeyEncrypted: 'iv:encrypted-key',
  apiSecretEncrypted: 'iv:encrypted-secret',
  initialBalance: '0',
  currentBalance: '0',
  totalWalletBalance: null,
  totalDeposits: '0',
  totalWithdrawals: '0',
  lastTransferSyncAt: null,
  currency: 'USDT',
  exchange: 'BINANCE',
  isActive: true,
  agentTradingEnabled: false,
  createdAt: new Date(0),
  updatedAt: new Date(0),
  ...overrides,
});

describe('isLiveBinanceFuturesWallet', () => {
  it.each<[string, Partial<Wallet>]>([
    ['a live Binance futures wallet', {}],
    ['a testnet Binance futures wallet', { walletType: 'testnet' }],
    ['a live futures wallet stored without an exchange', { exchange: null }],
  ])('is true for %s', (_description, overrides) => {
    expect(isLiveBinanceFuturesWallet(walletWith(overrides))).toBe(true);
  });

  it.each<[string, Partial<Wallet>]>([
    ['a paper futures wallet', { walletType: 'paper' }],
    ['a wallet that holds the paper-trading key', { apiKeyEncrypted: 'paper-trading' }],
    ['a live Binance spot wallet', { marketType: 'SPOT' }],
    ['a wallet stored without a market type', { marketType: null }],
    ['an Interactive Brokers wallet', { exchange: 'INTERACTIVE_BROKERS', marketType: 'SPOT' }],
    ['an Interactive Brokers wallet stored as futures', { exchange: 'INTERACTIVE_BROKERS', marketType: 'FUTURES' }],
  ])('is false for %s', (_description, overrides) => {
    expect(isLiveBinanceFuturesWallet(walletWith(overrides))).toBe(false);
  });
});
