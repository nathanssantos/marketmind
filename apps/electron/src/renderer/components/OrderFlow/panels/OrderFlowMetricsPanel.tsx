import { Box } from '@chakra-ui/react';
import { useLayoutStore } from '@renderer/store/layoutStore';
import { OrderFlowMetrics } from '../OrderFlowMetrics';

export const OrderFlowMetricsPanel = () => {
  const symbol = useLayoutStore((s) => s.getActiveTab()?.symbol ?? 'BTCUSDT');
  return (
    <Box h="100%" overflowY="auto" p={1.5}>
      <OrderFlowMetrics symbol={symbol} />
    </Box>
  );
};
