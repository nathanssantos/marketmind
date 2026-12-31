import { Tabs as ChakraTabs } from '@chakra-ui/react';
import { forwardRef } from 'react';
import type { WithoutCssProp } from './without-css-prop';

export type TabsTriggerProps = WithoutCssProp<ChakraTabs.TriggerProps>;

export const TabsTrigger = forwardRef<HTMLButtonElement, TabsTriggerProps>(({ px = 4, py = 2, ...props }, ref) => (
  <ChakraTabs.Trigger ref={ref} px={px} py={py} {...props} />
));
TabsTrigger.displayName = 'TabsTrigger';
