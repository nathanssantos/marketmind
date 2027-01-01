import { Box, Flex, Stack, Text } from '@chakra-ui/react';
import { Skeleton } from '@renderer/components/ui';
import type { ReactElement, ReactNode } from 'react';

interface MarketIndicatorPanelShellProps {
  title: string;
  badges?: ReactNode;
  isLoading: boolean;
  hasData: boolean;
  emptyMessage?: string;
  children: ReactNode;
}

export const MarketIndicatorPanelShell = ({
  title,
  badges,
  isLoading,
  hasData,
  emptyMessage = '–',
  children,
}: MarketIndicatorPanelShellProps): ReactElement => {
  const loadedContent = hasData ? children : <Text fontSize="xs" color="fg.muted">{emptyMessage}</Text>;

  return (
    <Stack h="100%" gap={2} p={1.5} overflow="hidden">
      <Flex align="center" justify="space-between" gap={2} flexShrink={0} flexWrap="wrap">
        <Text fontSize="sm" fontWeight="medium">{title}</Text>
        {badges}
      </Flex>
      <Box flex={1} minH={0}>
        {isLoading ? <Skeleton height="100%" /> : loadedContent}
      </Box>
    </Stack>
  );
};
