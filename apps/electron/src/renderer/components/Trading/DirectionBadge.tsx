import { Flex } from '@chakra-ui/react';
import { Badge, type DirectionMode } from '@renderer/components/ui';
import type { RouterOutputs } from '@renderer/services/trpc';
import type { ReactElement } from 'react';

export type BtcTrendStatus = Pick<RouterOutputs['autoTrading']['getBtcTrendStatus'], 'trend' | 'canLong' | 'canShort'>;

interface DirectionBadgeProps {
  directionMode: DirectionMode;
  btcTrendStatus?: BtcTrendStatus;
  showBtcTrend: boolean;
  skippedTrendCount?: number;
  isIB?: boolean;
}

const TREND_PALETTES: Partial<Record<string, string>> = { BULLISH: 'green', BEARISH: 'red' };

export const DirectionBadge = ({
  directionMode,
  btcTrendStatus,
  showBtcTrend,
  skippedTrendCount = 0,
  isIB,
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

  if (isIB || !showBtcTrend || !btcTrendStatus) return null;

  return (
    <Flex gap={2} align="center">
      <Badge colorPalette={TREND_PALETTES[btcTrendStatus.trend] ?? 'gray'} size="sm">
        BTC: {btcTrendStatus.trend}
        {!btcTrendStatus.canLong && ' (LONG blocked)'}
        {!btcTrendStatus.canShort && ' (SHORT blocked)'}
      </Badge>
      {skippedTrendCount > 0 && (
        <Badge colorPalette="orange" size="sm">
          {skippedTrendCount} filtered
        </Badge>
      )}
    </Flex>
  );
};
