import type { ImageProps as ChakraImageProps } from '@chakra-ui/react';
import { Image as ChakraImage } from '@chakra-ui/react';
import { forwardRef } from 'react';
import type { WithoutCssProp } from './without-css-prop';

export type ImageProps = WithoutCssProp<ChakraImageProps>;

export const Image = forwardRef<HTMLImageElement, ImageProps>((props, ref) => (
  <ChakraImage ref={ref} {...props} />
));

Image.displayName = 'Image';
