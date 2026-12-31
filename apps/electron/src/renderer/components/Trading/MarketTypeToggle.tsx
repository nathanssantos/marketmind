import { Group } from '@chakra-ui/react';
import type { MarketType } from '@marketmind/types';
import { Button } from '@renderer/components/ui';
import type { ReactElement } from 'react';

interface MarketTypeToggleProps {
  value: MarketType;
  onChange: (marketType: MarketType) => void;
  size: 'xs' | 'sm';
  flex?: string;
}

const MARKETS: { marketType: MarketType; label: string }[] = [
  { marketType: 'SPOT', label: 'Spot' },
  { marketType: 'FUTURES', label: 'Futures' },
];

export const MarketTypeToggle = ({ value, onChange, size, flex }: MarketTypeToggleProps): ReactElement => (
  <Group attached flex={flex}>
    {MARKETS.map(({ marketType, label }) => (
      <Button
        key={marketType}
        size={size}
        variant={value === marketType ? 'solid' : 'outline'}
        onClick={() => onChange(marketType)}
        flex={1}
      >
        {label}
      </Button>
    ))}
  </Group>
);
