import { Box, type BoxProps } from '@chakra-ui/react';
import type { ReactNode } from 'react';
import type { WithoutCssProp } from './without-css-prop';

type CardPartProps = WithoutCssProp<BoxProps> & { children: ReactNode };

export const CardRoot = ({ children, ...props }: CardPartProps) => (
  <Box
    borderWidth="1px"
    borderColor="border"
    borderRadius="lg"
    overflow="hidden"
    bg="bg.panel"
    {...props}
  >
    {children}
  </Box>
);

export const CardHeader = ({ children, ...props }: CardPartProps) => (
  <Box p={4} borderBottomWidth="1px" borderColor="border" {...props}>
    {children}
  </Box>
);

export const CardBody = ({ children, ...props }: CardPartProps) => (
  <Box p={4} {...props}>
    {children}
  </Box>
);
