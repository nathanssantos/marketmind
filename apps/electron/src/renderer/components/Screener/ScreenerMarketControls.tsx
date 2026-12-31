import type { MarketType, TimeInterval } from '@marketmind/types';
import { HStack } from '@chakra-ui/react';
import { Select, type SelectOption } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { useScreenerStore } from '../../store/screenerStore';
import { SCREENER_INTERVAL_OPTIONS } from './constants';

const MARKET_TYPE_OPTIONS: SelectOption[] = [
  { value: 'SPOT', label: 'Spot' },
  { value: 'FUTURES', label: 'Futures' },
];

export const ScreenerMarketControls = (): ReactElement => {
  const marketType = useScreenerStore((s) => s.marketType);
  const setMarketType = useScreenerStore((s) => s.setMarketType);
  const interval = useScreenerStore((s) => s.interval);
  const setInterval = useScreenerStore((s) => s.setInterval);

  return (
    <HStack gap={2}>
      <Select
        size="xs"
        value={marketType}
        options={MARKET_TYPE_OPTIONS}
        onChange={(chosen) => setMarketType(chosen as MarketType)}
        minWidth="90px"
      />
      <Select
        size="xs"
        value={interval}
        options={SCREENER_INTERVAL_OPTIONS}
        onChange={(chosen) => setInterval(chosen as TimeInterval)}
        minWidth="70px"
      />
    </HStack>
  );
};
