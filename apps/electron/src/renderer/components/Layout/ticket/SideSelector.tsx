import { HStack, Text } from '@chakra-ui/react';
import { Button, Switch, TooltipWrapper } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { OrderSide } from './ticketOrder';

const SIDES: { side: OrderSide; palette: string; testId: string }[] = [
  { side: 'BUY', palette: 'green', testId: 'trade-ticket-side-buy' },
  { side: 'SELL', palette: 'red', testId: 'trade-ticket-side-sell' },
];

interface OcoSwitchProps {
  isOn: boolean;
  onChange: (isOn: boolean) => void;
  hasBothLegs: boolean;
}

const OcoSwitch = ({ isOn, onChange, hasBothLegs }: OcoSwitchProps): ReactElement => {
  const { t } = useTranslation();

  const explanation = (): string => {
    if (!hasBothLegs) return t('chart.quickTrade.ocoNeedsBoth');
    return isOn ? t('chart.quickTrade.ocoOn') : t('chart.quickTrade.ocoOff');
  };

  return (
    <TooltipWrapper label={explanation()} showArrow>
      <HStack gap={1} flexShrink={0}>
        <Switch checked={isOn} onCheckedChange={onChange} size="sm" disabled={!hasBothLegs} aria-label={t('chart.quickTrade.oco')} data-testid="trade-ticket-oco-switch" />
        <Text fontSize="2xs" color="fg.muted">{t('chart.quickTrade.oco')}</Text>
      </HStack>
    </TooltipWrapper>
  );
};

interface SideSelectorProps {
  side: OrderSide;
  sideLabels: Record<OrderSide, string>;
  onSideChange: (side: OrderSide) => void;
  oco: OcoSwitchProps;
}

export const SideSelector = ({ side, sideLabels, onSideChange, oco }: SideSelectorProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <HStack gap={1.5} role="radiogroup" aria-label={t('common.side')}>
      {SIDES.map(({ side: option, palette, testId }) => {
        const isSelected = side === option;
        return (
          <Button
            key={option}
            size="2xs" fontSize="xs" h="24px" flex={1}
            role="radio" aria-checked={isSelected}
            variant={isSelected ? 'solid' : 'outline'}
            colorPalette={isSelected ? palette : undefined}
            onClick={() => onSideChange(option)}
            data-testid={testId}
          >
            {sideLabels[option]}
          </Button>
        );
      })}
      <OcoSwitch {...oco} />
    </HStack>
  );
};
