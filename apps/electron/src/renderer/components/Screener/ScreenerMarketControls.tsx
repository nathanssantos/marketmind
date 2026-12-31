import type { MarketType, TimeInterval } from '@marketmind/types';
import { HStack } from '@chakra-ui/react';
import { Select } from '@renderer/components/ui';
import { MARKET_TYPES, MARKET_TYPE_LABEL_KEYS } from '@renderer/constants/marketTypeLabels';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useScreenerStore } from '../../store/screenerStore';
import { SCREENER_INTERVAL_OPTIONS } from './constants';

export const ScreenerMarketControls = (): ReactElement => {
  const { t } = useTranslation();
  const marketType = useScreenerStore((s) => s.marketType);
  const setMarketType = useScreenerStore((s) => s.setMarketType);
  const interval = useScreenerStore((s) => s.interval);
  const setInterval = useScreenerStore((s) => s.setInterval);

  return (
    <HStack gap={2}>
      <Select
        size="xs"
        value={marketType}
        options={MARKET_TYPES.map((type) => ({ value: type, label: t(MARKET_TYPE_LABEL_KEYS[type]) }))}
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
