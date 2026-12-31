import { Box } from '@chakra-ui/react';
import { LogsTab } from '@renderer/components/MarketSidebar/tabs/LogsTab';

export const AutoTradingActivityPanel = () => (
  <Box h="100%" display="flex" flexDirection="column" minH={0} p={1.5}>
    <LogsTab />
  </Box>
);
