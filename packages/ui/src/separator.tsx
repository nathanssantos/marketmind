import type { SeparatorProps as ChakraSeparatorProps } from '@chakra-ui/react';
import { Separator as ChakraSeparator } from '@chakra-ui/react';
import { forwardRef } from 'react';
import type { WithoutCssProp } from './without-css-prop';

export type SeparatorProps = WithoutCssProp<ChakraSeparatorProps>;

export const Separator = forwardRef<HTMLHRElement, SeparatorProps>((props, ref) => (
  <ChakraSeparator ref={ref} {...props} />
));

Separator.displayName = 'Separator';
