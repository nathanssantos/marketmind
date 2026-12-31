import { Flex, Text, VStack } from '@chakra-ui/react';
import type { TicketAssetProfile } from '@renderer/hooks/useTicketAssetProfile';
import { formatChartPrice } from '@renderer/utils/formatters';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { TicketDraft } from './useTicketDraft';
import type { TicketOrder } from './useTicketOrder';

const NOTHING_TO_SHOW = '—';

const SummaryRow = ({ label, value, valueColor = 'fg' }: { label: string; value: string; valueColor?: string }): ReactElement => (
  <Flex justify="space-between" gap={2}>
    <Text fontSize="2xs" color="fg.muted">{label}</Text>
    <Text fontSize="2xs" fontWeight="medium" color={valueColor} textAlign="right">{value}</Text>
  </Flex>
);

interface TicketSummaryProps {
  profile: TicketAssetProfile;
  draft: TicketDraft;
  order: TicketOrder;
}

export const TicketSummary = ({ profile, draft, order }: TicketSummaryProps): ReactElement => {
  const { t } = useTranslation();
  const { liquidationPrice, riskPercent, riskReward } = order;
  const hasValue = draft.hasReferencePrice && order.quantityNumber > 0;
  const showsRisk = draft.stopLoss.isEnabled && !order.reducesPosition;

  const amount = (value: number): string => (hasValue ? `${formatChartPrice(value)} ${profile.quoteCurrency}` : NOTHING_TO_SHOW);

  return (
    <VStack gap={0.5} align="stretch" px={0.5}>
      <SummaryRow label={t('chart.quickTrade.totalValue')} value={amount(order.totalValue)} />
      {profile.showsMargin && (
        <SummaryRow label={t('chart.quickTrade.margin')} value={amount(order.marginRequired)} />
      )}
      {profile.showsLiquidation && (
        <SummaryRow label={t('chart.quickTrade.liquidation')} value={liquidationPrice > 0 ? formatChartPrice(liquidationPrice) : NOTHING_TO_SHOW} valueColor="trading.loss" />
      )}
      {showsRisk && (
        <SummaryRow label={t('chart.quickTrade.risk')} value={riskPercent === null ? NOTHING_TO_SHOW : `${riskPercent.toFixed(2)}% ${t('chart.quickTrade.ofBalance')}`} valueColor="trading.loss" />
      )}
      {showsRisk && draft.takeProfit.isEnabled && (
        <SummaryRow label={t('chart.quickTrade.riskReward')} value={riskReward === null ? NOTHING_TO_SHOW : `1 : ${riskReward.toFixed(2)}`} />
      )}
    </VStack>
  );
};
