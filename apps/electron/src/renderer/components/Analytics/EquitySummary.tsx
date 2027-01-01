import { Box, HStack, Text } from '@chakra-ui/react';
import { formatSignedPercent, formatWalletCurrency, formatWalletCurrencyWithSign } from '@renderer/utils/currencyFormatter';
import type { ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { finiteOrZero, type EquityChartPoint } from './equityCurve';

interface SummaryItemProps {
  label: string;
  color?: string;
  children: ReactNode;
}

const SummaryItem = ({ label, color, children }: SummaryItemProps): ReactElement => (
  <Box>
    <Text color="fg.muted" fontSize="2xs">{label}</Text>
    <Text fontWeight="semibold" color={color}>{children}</Text>
  </Box>
);

export const EquitySummary = ({ point, currency }: { point: EquityChartPoint; currency: string }): ReactElement => {
  const { t } = useTranslation();

  return (
    <HStack gap={6} fontSize="xs" px={1}>
      <SummaryItem label={t('analytics.realProfit')} color={point.realProfit >= 0 ? 'trading.profit' : 'trading.loss'}>
        {formatWalletCurrencyWithSign(finiteOrZero(point.realProfit), currency)} ({formatSignedPercent(point.realProfitPercent)})
      </SummaryItem>
      <SummaryItem label={t('analytics.breakeven')}>{formatWalletCurrency(finiteOrZero(point.breakeven), currency)}</SummaryItem>
      <SummaryItem label={t('trading.wallets.equity')}>{formatWalletCurrency(finiteOrZero(point.equity), currency)}</SummaryItem>
    </HStack>
  );
};
