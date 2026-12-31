import { getKlineClose, type Kline, type PositionSide, type VwapFilterResult } from '@marketmind/types';
import { latestIndicators, latestValueOf } from '../pine/latest-indicators';

const MIN_KLINES_REQUIRED = 5;
const AT_VWAP_PERCENT = 0.1;

export type { VwapFilterResult };

const withoutData = (missing: string): VwapFilterResult => ({
  isAllowed: false,
  vwap: null,
  currentPrice: null,
  priceVsVwap: null,
  reason: `No data: ${missing}`,
});

const positionOf = (price: number, vwap: number, differencePercent: number): NonNullable<VwapFilterResult['priceVsVwap']> => {
  if (Math.abs(differencePercent) < AT_VWAP_PERCENT) return 'AT';
  return price > vwap ? 'ABOVE' : 'BELOW';
};

const RULES: Record<PositionSide, { opposite: VwapFilterResult['priceVsVwap']; aligned: string; signs: { allowed: string; blocked: string } }> = {
  LONG: { opposite: 'BELOW', aligned: 'above', signs: { allowed: '+', blocked: '' } },
  SHORT: { opposite: 'ABOVE', aligned: 'below', signs: { allowed: '', blocked: '+' } },
};

export const checkVwapCondition = async (klines: Kline[], direction: PositionSide): Promise<VwapFilterResult> => {
  const signal = klines.at(-1);
  if (!signal || klines.length < MIN_KLINES_REQUIRED) {
    return withoutData(`insufficient klines (${klines.length} < ${MIN_KLINES_REQUIRED})`);
  }

  const vwap = latestValueOf(await latestIndicators.compute('vwap', klines));
  if (vwap === null || isNaN(vwap)) return withoutData('VWAP calculation returned invalid value');

  const currentPrice = getKlineClose(signal);
  const differencePercent = ((currentPrice - vwap) / vwap) * 100;
  const priceVsVwap = positionOf(currentPrice, vwap, differencePercent);
  const { opposite, aligned, signs } = RULES[direction];
  const isAllowed = priceVsVwap !== opposite;
  const alignedOrAt = priceVsVwap === 'AT' ? 'at' : aligned;
  const position = isAllowed ? alignedOrAt : priceVsVwap.toLowerCase();
  const sign = isAllowed ? signs.allowed : signs.blocked;

  return {
    isAllowed,
    vwap,
    currentPrice,
    priceVsVwap,
    reason: `${direction} ${isAllowed ? 'allowed' : 'blocked'}: price (${currentPrice.toFixed(2)}) ${position} VWAP (${vwap.toFixed(2)}) - ${sign}${differencePercent.toFixed(2)}%`,
  };
};
