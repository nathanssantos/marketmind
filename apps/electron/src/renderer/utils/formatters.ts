import { formatPriceDisplay } from '@marketmind/utils';

export { formatPriceDisplay };

export const getChartPriceDecimals = (price: number): number => {
  const absPrice = Math.abs(price);
  if (absPrice >= 100) return 2;
  if (absPrice >= 1) return 3;
  if (absPrice >= 0.1) return 4;
  if (absPrice >= 0.01) return 5;
  return 6;
};

export const formatChartPrice = (price: number): string => {
  return price.toFixed(getChartPriceDecimals(price));
};

export const formatDateTimeTooltip = (timestamp: number | Date): string => {
  const date = timestamp instanceof Date ? timestamp : new Date(timestamp);
  
  const hours = date.getHours().toString().padStart(2, '0');
  const minutes = date.getMinutes().toString().padStart(2, '0');
  const seconds = date.getSeconds().toString().padStart(2, '0');
  const day = date.getDate().toString().padStart(2, '0');
  const month = (date.getMonth() + 1).toString().padStart(2, '0');
  const year = date.getFullYear();

  return `${day}/${month}/${year} ${hours}:${minutes}:${seconds}`;
};

export type TimeLabelPriority = 'year' | 'month' | 'day' | 'hour' | 'minute';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const getTimeLabelPriority = (
  timestamp: number,
  prevTimestamp: number | null,
): TimeLabelPriority => {
  const date = new Date(timestamp);
  const prev = prevTimestamp ? new Date(prevTimestamp) : null;

  if (date.getFullYear() !== prev?.getFullYear()) return 'year';
  if (date.getMonth() !== prev.getMonth()) return 'month';
  if (date.getDate() !== prev.getDate()) return 'day';
  if (date.getHours() !== prev.getHours()) return 'hour';
  return 'minute';
};

export const formatTimeLabel = (
  timestamp: number,
  priority: TimeLabelPriority,
): string => {
  const date = new Date(timestamp);

  switch (priority) {
    case 'year':
      return date.getFullYear().toString();
    case 'month':
      return MONTH_NAMES[date.getMonth()] ?? '';
    case 'day':
      return date.getDate().toString();
    case 'hour':
      return `${date.getHours().toString().padStart(2, '0')}:00`;
    case 'minute':
      return `${date.getHours().toString().padStart(2, '0')}:${date.getMinutes().toString().padStart(2, '0')}`;
  }
};
