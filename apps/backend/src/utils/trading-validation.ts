import type { MarketType, PositionSide } from '@marketmind/types';
import { badRequest } from './trpc-errors';

export const isDirectionAllowed = (
  directionMode: 'auto' | 'long_only' | 'short_only' | undefined,
  direction: PositionSide,
): boolean => {
  if (directionMode === 'long_only' && direction === 'SHORT') return false;
  if (directionMode === 'short_only' && direction === 'LONG') return false;
  return true;
};

export const isSideAllowedOnMarket = (marketType: MarketType | null | undefined, side: PositionSide): boolean =>
  !(marketType === 'SPOT' && side === 'SHORT');

export const assertSideAllowedOnMarket = (marketType: MarketType | null | undefined, side: PositionSide): void => {
  if (!isSideAllowedOnMarket(marketType, side)) throw badRequest('Spot wallets cannot open short positions');
};

export const assertFuturesWallet = (wallet: { marketType: MarketType | null }): void => {
  if (wallet.marketType === 'SPOT') throw badRequest('Spot wallets cannot trade futures');
};

export const LIVE_SPOT_ORDERS_OFF = 'Orders on live spot wallets are turned off in this version. Use the exchange to buy, sell or change protection.';

export const LIVE_SCALPING_OFF = 'Automatic scalping on live wallets is turned off in this version. Use a paper or testnet wallet.';

export const SETUP_EXECUTION_IS_PAPER_ONLY = 'A setup can only be opened this way on a paper wallet. On a live wallet the robot opens it with an order on the exchange.';

export const assertNotLiveSpot = (wallet: { walletType: string | null }, marketType: string | null | undefined): void => {
  if (isLiveWallet(wallet) && marketType === 'SPOT') throw badRequest(LIVE_SPOT_ORDERS_OFF);
};

export const isLiveWallet = (wallet: { walletType: string | null }): boolean => wallet.walletType === 'live';

export const assertCanStartScalping = (wallet: { walletType: string | null }): void => {
  if (isLiveWallet(wallet)) throw badRequest(LIVE_SCALPING_OFF);
};
