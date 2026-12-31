import type { AlertRootProps as ChakraAlertRootProps } from '@chakra-ui/react';
import { Alert as ChakraAlert } from '@chakra-ui/react';
import { forwardRef } from 'react';
import type { WithoutCssProp } from './without-css-prop';

export type AlertRootProps = WithoutCssProp<ChakraAlertRootProps>;

export const AlertRoot = forwardRef<HTMLDivElement, AlertRootProps>((props, ref) => (
  <ChakraAlert.Root ref={ref} {...props} />
));

AlertRoot.displayName = 'AlertRoot';
