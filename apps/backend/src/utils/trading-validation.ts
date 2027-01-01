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

export const LIVE_SPOT_ORDERS_OFF = 'Spot orders on a live futures wallet and automatic trading on live spot wallets are turned off in this version. Use the exchange instead.';

export const SETUP_EXECUTION_IS_PAPER_ONLY = 'A setup can only be opened this way on a paper wallet. On a live wallet the robot opens it with an order on the exchange.';

export const assertNotLiveSpot = (wallet: { walletType: string | null }, marketType: string | null | undefined): void => {
  if (isLiveWallet(wallet) && marketType === 'SPOT') throw badRequest(LIVE_SPOT_ORDERS_OFF);
};

export const isLiveWallet = (wallet: { walletType: string | null }): boolean => wallet.walletType === 'live';
