import { Box } from '@chakra-ui/react';
import { WatchersTab } from '@renderer/components/MarketSidebar/tabs/WatchersTab';

export const WatchersPanel = () => (
  <Box h="100%" overflowY="auto" p={1.5}>
    <WatchersTab />
  </Box>
);
