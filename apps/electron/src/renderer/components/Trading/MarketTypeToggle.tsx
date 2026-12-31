import { Group } from '@chakra-ui/react';
import type { MarketType } from '@marketmind/types';
import { Button } from '@renderer/components/ui';
import { MARKET_TYPES, MARKET_TYPE_LABEL_KEYS } from '@renderer/constants/marketTypeLabels';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

interface MarketTypeToggleProps {
  value: MarketType;
  onChange: (marketType: MarketType) => void;
  size: 'xs' | 'sm';
  flex?: string;
}

export const MarketTypeToggle = ({ value, onChange, size, flex }: MarketTypeToggleProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <Group attached flex={flex}>
      {MARKET_TYPES.map((marketType) => (
        <Button
          key={marketType}
          size={size}
          variant={value === marketType ? 'solid' : 'outline'}
          onClick={() => onChange(marketType)}
          flex={1}
        >
          {t(MARKET_TYPE_LABEL_KEYS[marketType])}
        </Button>
      ))}
    </Group>
  );
};
