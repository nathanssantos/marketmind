import { Box } from '@chakra-ui/react';
import { TimeframeSelector } from '@renderer/components/Chart/TimeframeSelector';
import type { ReactElement } from 'react';
import { MarketTypeToggle } from './MarketTypeToggle';
import type { QuickStart } from './useQuickStart';
import { WatcherCountInput } from './WatcherCountInput';

interface QuickStartControlsProps {
  quickStart: QuickStart;
  size: 'xs' | 'sm';
}

export const QuickStartControls = ({ quickStart, size }: QuickStartControlsProps): ReactElement => (
  <>
    <MarketTypeToggle size={size} value={quickStart.marketType} onChange={quickStart.setMarketType} flex="0 0 180px" />
    <Box>
      <TimeframeSelector selectedTimeframe={quickStart.timeframe} onTimeframeChange={quickStart.setTimeframe} />
    </Box>
    <WatcherCountInput
      size={size}
      count={quickStart.count}
      onChange={quickStart.setCount}
      max={quickStart.effectiveMax}
      isLoadingMax={quickStart.isLoading}
      tooltip={quickStart.capitalTooltip}
    />
  </>
);
