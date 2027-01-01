import { Text, VStack } from '@chakra-ui/react';
import { formatChartPrice } from '@renderer/utils/formatters';
import type { KeyboardEvent, ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { ProtectionField } from './ProtectionField';
import { priceFromPercent } from './ticketOrder';
import type { TicketDraft } from './useTicketDraft';
import type { TicketOrder } from './useTicketOrder';

const DEFAULT_SL_PERCENT = 2;
const DEFAULT_TP_PERCENT = 3;

interface ProtectionFieldsProps {
  draft: TicketDraft;
  order: TicketOrder;
  priceKeyHandler: (price: string, onChange: (price: string) => void) => (event: KeyboardEvent<HTMLInputElement>) => void;
}

export const ProtectionFields = ({ draft, order, priceKeyHandler }: ProtectionFieldsProps): ReactElement => {
  const { t } = useTranslation();
  const { side, referencePrice, hasReferencePrice, stopLoss, takeProfit } = draft;
  const { reducesPosition } = order;

  const suggestedPrice = (percent: number): string =>
    hasReferencePrice ? formatChartPrice(priceFromPercent(referencePrice, percent, side)) : '';

  return (
    <VStack gap={1} align="stretch">
      <ProtectionField
        testId="trade-ticket-sl"
        label={t('chart.quickTrade.stopLoss')}
        leg={stopLoss}
        placeholder={suggestedPrice(-DEFAULT_SL_PERCENT)}
        invalid={order.isStopLossInvalid}
        dimmed={reducesPosition}
        onPriceKeyDown={priceKeyHandler(stopLoss.price, stopLoss.changePrice)}
      />
      <ProtectionField
        testId="trade-ticket-tp"
        label={t('chart.quickTrade.takeProfit')}
        leg={takeProfit}
        placeholder={suggestedPrice(DEFAULT_TP_PERCENT)}
        invalid={order.isTakeProfitInvalid}
        dimmed={reducesPosition}
        onPriceKeyDown={priceKeyHandler(takeProfit.price, takeProfit.changePrice)}
      />
      {reducesPosition && (
        <Text fontSize="2xs" color="fg.muted" px={0.5}>{t('chart.quickTrade.reduceNote')}</Text>
      )}
    </VStack>
  );
};
