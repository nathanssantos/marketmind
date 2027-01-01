import type { TextareaProps as ChakraTextareaProps } from '@chakra-ui/react';
import { Textarea as ChakraTextarea } from '@chakra-ui/react';
import { forwardRef } from 'react';
import type { WithoutCssProp } from './without-css-prop';

export type TextareaProps = WithoutCssProp<ChakraTextareaProps>;

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>((props, ref) => (
  <ChakraTextarea ref={ref} {...props} />
));

Textarea.displayName = 'Textarea';
