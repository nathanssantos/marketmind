import type { LinkProps as ChakraLinkProps } from '@chakra-ui/react';
import { Link as ChakraLink } from '@chakra-ui/react';
import { forwardRef } from 'react';
import type { WithoutCssProp } from './without-css-prop';

export type LinkProps = WithoutCssProp<ChakraLinkProps>;

export const Link = forwardRef<HTMLAnchorElement, LinkProps>((props, ref) => (
  <ChakraLink ref={ref} {...props} />
));

Link.displayName = 'Link';
