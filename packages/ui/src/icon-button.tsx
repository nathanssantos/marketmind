import type { IconButtonProps as ChakraIconButtonProps } from '@chakra-ui/react';
import { IconButton as ChakraIconButton } from '@chakra-ui/react';
import { forwardRef } from 'react';
import type { WithoutCssProp } from './without-css-prop';

export type IconButtonProps = WithoutCssProp<ChakraIconButtonProps>;

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>((props, ref) => (
  <ChakraIconButton ref={ref} {...props} />
));

IconButton.displayName = 'IconButton';
