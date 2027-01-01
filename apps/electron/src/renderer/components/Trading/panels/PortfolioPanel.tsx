import { Box } from '@chakra-ui/react';
import { Portfolio } from '../Portfolio';

export const PortfolioPanel = () => (
  <Box h="100%" overflowY="auto" p={1.5} display="flex" flexDirection="column">
    <Portfolio />
  </Box>
);
