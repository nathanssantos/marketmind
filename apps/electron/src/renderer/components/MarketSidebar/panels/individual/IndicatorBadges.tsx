import { Flex, type FlexProps } from '@chakra-ui/react';
import { Badge } from '@renderer/components/ui';
import type { ReactElement, ReactNode } from 'react';

interface IndicatorBadgesProps {
  flexWrap?: FlexProps['flexWrap'];
  children: ReactNode;
}

export const IndicatorBadges = ({ flexWrap, children }: IndicatorBadgesProps): ReactElement => (
  <Flex align="center" gap={2} flexWrap={flexWrap}>
    {children}
  </Flex>
);

interface IndicatorBadgeProps {
  palette: string;
  children: ReactNode;
}

export const IndicatorBadge = ({ palette, children }: IndicatorBadgeProps): ReactElement => (
  <Badge colorPalette={palette} size="xs" px={2}>{children}</Badge>
);

interface ChangeBadgeProps {
  change: number | null;
  decimals?: number;
  unit?: string;
}

export const ChangeBadge = ({ change, decimals = 1, unit = '' }: ChangeBadgeProps): ReactElement | null => {
  if (change === null) return null;

  return (
    <IndicatorBadge palette={change >= 0 ? 'green' : 'red'}>
      24h: {change >= 0 ? '+' : ''}{change.toFixed(decimals)}{unit}
    </IndicatorBadge>
  );
};
