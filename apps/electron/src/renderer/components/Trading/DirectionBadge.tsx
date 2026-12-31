import { Badge, type DirectionMode } from '@renderer/components/ui';
import type { RouterOutputs } from '@renderer/services/trpc';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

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
  const { t } = useTranslation();

  if (directionMode === 'long_only') {
    return (
      <Badge colorPalette="green" size="sm">
        {t('tradingProfiles.directionBadge.longOnly')}
      </Badge>
    );
  }

  if (directionMode === 'short_only') {
    return (
      <Badge colorPalette="red" size="sm">
        {t('tradingProfiles.directionBadge.shortOnly')}
      </Badge>
    );
  }

  if (!showBtcTrend || !btcTrendStatus) return null;

  return (
    <Badge colorPalette={TREND_PALETTES[btcTrendStatus.trend] ?? 'gray'} size="sm">
      BTC: {t(`tradingProfiles.directionBadge.trends.${btcTrendStatus.trend}`)}
      {!btcTrendStatus.canLong && ` ${t('tradingProfiles.directionBadge.longBlocked')}`}
      {!btcTrendStatus.canShort && ` ${t('tradingProfiles.directionBadge.shortBlocked')}`}
    </Badge>
  );
};
