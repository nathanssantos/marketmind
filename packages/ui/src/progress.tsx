import { Progress as ChakraProgress } from '@chakra-ui/react';
import type { ReactNode } from 'react';

interface ProgressRootProps {
  value: number | null;
  max?: number;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  colorPalette?: string;
  children: ReactNode;
}

export const ProgressRoot = ({ value, max, size = 'md', colorPalette = 'blue', children }: ProgressRootProps) => {
  return (
    <ChakraProgress.Root value={value} max={max} size={size} colorPalette={colorPalette}>
      {children}
    </ChakraProgress.Root>
  );
};

export const ProgressBar = () => (
  <ChakraProgress.Track>
    <ChakraProgress.Range />
  </ChakraProgress.Track>
);
