import type { SkeletonProps as ChakraSkeletonProps } from '@chakra-ui/react';
import { Skeleton as ChakraSkeleton } from '@chakra-ui/react';
import { forwardRef } from 'react';
import type { WithoutCssProp } from './without-css-prop';

export type SkeletonProps = WithoutCssProp<ChakraSkeletonProps>;

export const Skeleton = forwardRef<HTMLDivElement, SkeletonProps>((props, ref) => (
  <ChakraSkeleton ref={ref} {...props} />
));

Skeleton.displayName = 'Skeleton';
