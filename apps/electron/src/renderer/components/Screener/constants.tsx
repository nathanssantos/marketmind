import type { TimeInterval } from '@marketmind/types';
import type { SelectOption } from '@renderer/components/ui';


const SCANNER_TIMEFRAME_OPTIONS: { value: TimeInterval; label: string }[] = [
  { value: '15m', label: '15m' },
  { value: '30m', label: '30m' },
  { value: '1h', label: '1h' },
  { value: '4h', label: '4h' },
];

export const SCREENER_INTERVAL_OPTIONS: SelectOption[] = [
  ...SCANNER_TIMEFRAME_OPTIONS,
  { value: '1d', label: '1d' },
];

