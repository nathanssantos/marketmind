import { Badge, type DirectionMode } from '@renderer/components/ui';
import type { RouterOutputs } from '@renderer/services/trpc';
import type { ReactElement } from 'react';

export type BtcTrendStatus = Pick<RouterOutputs['autoTrading']['getBtcTrendStatus'], 'trend' | 'canLong' | 'canShort'>;

interface DirectionBadgeProps {
  directionMode: DirectionMode;
  btcTrendStatus?: BtcTrendStatus;
  showBtcTrend: boolean;
}

const TREND_PALETTES: Partial<Record<string, string>> = { BULLISH: 'green', BEARISH: 'red' };

export const DirectionBadge = ({
  directionMode,
  btcTrendStatus,
  showBtcTrend,
}: DirectionBadgeProps): ReactElement | null => {
  if (directionMode === 'long_only') {
    return (
      <Badge colorPalette="green" size="sm">
        LONG ONLY (SHORT blocked)
      </Badge>
    );
  }

  if (directionMode === 'short_only') {
    return (
      <Badge colorPalette="red" size="sm">
        SHORT ONLY (LONG blocked)
      </Badge>
    );
  }

  if (!showBtcTrend || !btcTrendStatus) return null;

  return (
    <Badge colorPalette={TREND_PALETTES[btcTrendStatus.trend] ?? 'gray'} size="sm">
      BTC: {btcTrendStatus.trend}
      {!btcTrendStatus.canLong && ' (LONG blocked)'}
      {!btcTrendStatus.canShort && ' (SHORT blocked)'}
    </Badge>
  );
};
