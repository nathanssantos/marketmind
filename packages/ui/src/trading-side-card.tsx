import { Box } from '@chakra-ui/react';
import type { ReactNode } from 'react';

export interface TradingSideCardProps {
  children: ReactNode;
  side: 'LONG' | 'SHORT';
}

export const TradingSideCard = ({ children, side }: TradingSideCardProps) => {
  return (
    <Box
      p={3}
      bg="bg.surface"
      borderRadius="md"
      borderLeft="4px solid"
      borderColor={side === 'LONG' ? 'trading.long' : 'trading.short'}
    >
      {children}
    </Box>
  );
};
