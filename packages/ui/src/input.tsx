import type { InputProps as ChakraInputProps } from '@chakra-ui/react';
import { Input as ChakraInput } from '@chakra-ui/react';
import { forwardRef } from 'react';
import type { WithoutCssProp } from './without-css-prop';

export type InputProps = WithoutCssProp<ChakraInputProps>;

export const Input = forwardRef<HTMLInputElement, InputProps>((props, ref) => (
  <ChakraInput ref={ref} px={3} {...props} />
));

Input.displayName = 'Input';

