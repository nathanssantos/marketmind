import { Stack, Text } from '@chakra-ui/react';
import { RecordRow } from '@renderer/components/ui';
import { formatSignedPercent, formatWalletCurrency, formatWalletCurrencyWithSign } from '@renderer/utils/currencyFormatter';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { finiteOrZero, type EquityChartPoint, type SeriesStyle } from './equityCurve';

interface EquityTooltipProps {
  active?: boolean;
  payload?: { payload: EquityChartPoint }[];
  currency: string;
  equityColor: string | undefined;
  breakevenColor: string | undefined;
  shownSeries: SeriesStyle[];
}

export const EquityTooltip = ({ active, payload, currency, equityColor, breakevenColor, shownSeries }: EquityTooltipProps): ReactElement | null => {
  const { t } = useTranslation();
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;

  return (
    <RecordRow tone="panel">
      <Text fontSize="xs" fontWeight="medium" mb={1}>
        {point.time}
      </Text>
      <Stack gap={0.5} fontSize="2xs">
        <Text style={{ color: equityColor }}>
          {t('trading.wallets.equity')}: {formatWalletCurrency(finiteOrZero(point.equity), currency)}
        </Text>
        <Text style={{ color: breakevenColor }}>
          {t('analytics.breakeven')}: {formatWalletCurrency(finiteOrZero(point.breakeven), currency)}
        </Text>
        <Text color={point.realProfit >= 0 ? 'trading.profit' : 'trading.loss'}>
          {t('analytics.realProfit')}: {formatWalletCurrencyWithSign(finiteOrZero(point.realProfit), currency)} (
          {formatSignedPercent(point.realProfitPercent)})
        </Text>
        {shownSeries.map(({ series, label, color }) => (
          <Text key={series} style={{ color }}>
            {label}: {formatWalletCurrencyWithSign(finiteOrZero(point[series]), currency)}
          </Text>
        ))}
      </Stack>
    </RecordRow>
  );
};
