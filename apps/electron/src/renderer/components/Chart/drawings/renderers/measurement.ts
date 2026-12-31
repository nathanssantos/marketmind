import { formatChartPrice } from '@renderer/utils/formatters';
import { formatSignedPercent } from '../../signedPercent';

export const MEASUREMENT_FONT = '11px monospace';
export const MEASUREMENT_BACKGROUND = 'rgba(0, 0, 0, 0.7)';
export const MEASUREMENT_PADDING = 4;

interface MeasuredRange {
  startIndex: number;
  startPrice: number;
  endIndex: number;
  endPrice: number;
}

export const percentChangeOf = ({ startPrice, endPrice }: Pick<MeasuredRange, 'startPrice' | 'endPrice'>): number =>
  startPrice === 0 ? 0 : ((endPrice - startPrice) / startPrice) * 100;

export const measurementLabelOf = (range: MeasuredRange, barsLabel: string): string => {
  const bars = Math.round(Math.abs(range.endIndex - range.startIndex));
  const change = range.endPrice - range.startPrice;
  return `${bars} ${barsLabel}  ${change >= 0 ? '+' : ''}${formatChartPrice(change)} (${formatSignedPercent(percentChangeOf(range))})`;
};
