import type { FilterResults, PositionSide } from '@marketmind/types';

export type FundingFilterResult = NonNullable<FilterResults['fundingRate']>;

export const FUNDING_FILTER = {
  WARNING_THRESHOLD: 0.0005,
  BLOCK_THRESHOLD: 0.001,
} as const;

const levelOf = (fundingRate: number): FundingFilterResult['fundingLevel'] => {
  const size = Math.abs(fundingRate);
  if (size >= FUNDING_FILTER.BLOCK_THRESHOLD) return 'EXTREME';
  return size >= FUNDING_FILTER.WARNING_THRESHOLD ? 'WARNING' : 'NORMAL';
};

const contrarianSignalOf = (fundingRate: number): FundingFilterResult['signal'] =>
  fundingRate > 0 ? 'SHORT_CONTRARIAN' : 'LONG_CONTRARIAN';

export const checkFundingRate = (
  fundingRate: number | null,
  direction: PositionSide,
  nextFundingTime: Date | null = null,
): FundingFilterResult => {
  if (fundingRate === null) {
    return {
      isAllowed: false,
      currentRate: null,
      fundingLevel: 'NORMAL',
      signal: 'NEUTRAL',
      nextFundingTime,
      reason: 'No data: Funding rate not available',
    };
  }

  const fundingLevel = levelOf(fundingRate);
  const isCrowded = direction === 'LONG' ? fundingRate > 0 : fundingRate < 0;
  const isBlocked = fundingLevel === 'EXTREME' && isCrowded;
  const shownRate = `${(fundingRate * 100).toFixed(4)}%`;
  const sign = fundingRate > 0 ? 'positive' : 'negative';
  const crowd = direction.toLowerCase();
  const reasonOf = (): string => {
    if (isBlocked) return `${direction} blocked: extreme ${sign} funding (${shownRate}) - crowded ${crowd} trade`;
    if (fundingLevel !== 'WARNING') return `Funding rate ${shownRate} within normal range`;
    return isCrowded
      ? `WARNING: elevated ${sign} funding (${shownRate}) - potential ${crowd} squeeze risk`
      : `Funding rate ${shownRate} within acceptable range`;
  };

  return {
    isAllowed: !isBlocked,
    currentRate: fundingRate,
    fundingLevel,
    signal: fundingLevel === 'NORMAL' ? 'NEUTRAL' : contrarianSignalOf(fundingRate),
    nextFundingTime,
    reason: reasonOf(),
  };
};
