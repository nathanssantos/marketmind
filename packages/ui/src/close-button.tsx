import type { CloseButtonProps as ChakraCloseButtonProps } from '@chakra-ui/react';
import { CloseButton as ChakraCloseButton } from '@chakra-ui/react';
import { forwardRef } from 'react';

export type CloseButtonProps = ChakraCloseButtonProps;

export const CloseButton = forwardRef<HTMLButtonElement, CloseButtonProps>((props, ref) => (
  <ChakraCloseButton ref={ref} css={{ '&:focus:not(:focus-visible)': { outline: 'none', boxShadow: 'none' } }} {...props} />
));

CloseButton.displayName = 'CloseButton';
