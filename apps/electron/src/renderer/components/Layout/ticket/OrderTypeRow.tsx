import { HStack } from '@chakra-ui/react';
import { Button, Input } from '@renderer/components/ui';
import type { KeyboardEvent, ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { OrderTypeChoice } from './ticketOrder';

interface OrderTypeTabProps {
  label: string;
  isSelected: boolean;
  sharesRowWithPrice: boolean;
  onSelect: () => void;
}

const OrderTypeTab = ({ label, isSelected, sharesRowWithPrice, onSelect }: OrderTypeTabProps): ReactElement => (
  <Button
    size="2xs" fontSize="xs" h="22px"
    flex={sharesRowWithPrice ? '0 0 auto' : 1}
    px={sharesRowWithPrice ? 3 : undefined}
    variant={isSelected ? 'solid' : 'outline'}
    colorPalette={isSelected ? 'accent' : undefined}
    onClick={onSelect}
    role="tab" aria-selected={isSelected}
  >
    {label}
  </Button>
);

interface OrderTypeRowProps {
  orderType: OrderTypeChoice;
  labels: Record<OrderTypeChoice, string>;
  onOrderTypeChange: (orderType: OrderTypeChoice) => void;
  limitPrice: string;
  midPrice: number;
  onLimitPriceChange: (price: string) => void;
  onLimitPriceKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
}

export const OrderTypeRow = ({
  orderType,
  labels,
  onOrderTypeChange,
  limitPrice,
  midPrice,
  onLimitPriceChange,
  onLimitPriceKeyDown,
}: OrderTypeRowProps): ReactElement => {
  const { t } = useTranslation();
  const isLimit = orderType === 'LIMIT';
  const hasMidPrice = midPrice > 0;

  return (
    <HStack gap={1} role="tablist" aria-label={t('chart.quickTrade.orderType')}>
      <OrderTypeTab label={labels.MARKET} isSelected={!isLimit} sharesRowWithPrice={isLimit} onSelect={() => onOrderTypeChange('MARKET')} />
      <OrderTypeTab label={labels.LIMIT} isSelected={isLimit} sharesRowWithPrice={isLimit} onSelect={() => onOrderTypeChange('LIMIT')} />
      {isLimit && (
        <>
          <Input
            size="xs" h="22px" flex={1} type="number"
            aria-label={t('chart.quickTrade.limitPrice')}
            value={limitPrice}
            onChange={(e) => onLimitPriceChange(e.target.value)}
            onKeyDown={onLimitPriceKeyDown}
            placeholder={hasMidPrice ? midPrice.toString() : ''}
          />
          <Button size="2xs" fontSize="xs" h="22px" variant="outline" color="fg.muted" onClick={() => onLimitPriceChange(midPrice.toString())} disabled={!hasMidPrice}>
            {t('chart.quickTrade.mid')}
          </Button>
        </>
      )}
    </HStack>
  );
};
