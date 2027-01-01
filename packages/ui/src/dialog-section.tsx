import { Box, Flex, Stack, Text } from '@chakra-ui/react';
import { MM } from '@marketmind/tokens';
import type { ReactNode } from 'react';

export interface DialogSectionProps {
  title?: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  gap?: number;
}

export const DialogSection = ({
  title,
  description,
  action,
  children,
  gap = MM.spacing.row.gap,
}: DialogSectionProps) => {
  return (
    <Box>
      {(title !== undefined || action !== undefined || description !== undefined) && (
        <Flex
          align="flex-start"
          justify="space-between"
          gap={3}
          mb={2}
        >
          <Box flex={1} minW={0}>
            {title !== undefined && (
              <Text
                fontSize={MM.typography.sectionTitle.fontSize}
                fontWeight={MM.typography.sectionTitle.fontWeight}
              >
                {title}
              </Text>
            )}
            {description !== undefined && (
              <Text
                fontSize={MM.typography.sectionDescription.fontSize}
                color={MM.typography.sectionDescription.color}
                lineHeight={MM.typography.sectionDescription.lineHeight}
                mt={0.5}
              >
                {description}
              </Text>
            )}
          </Box>
          {action !== undefined && <Box flexShrink={0}>{action}</Box>}
        </Flex>
      )}
      <Stack gap={gap}>{children}</Stack>
    </Box>
  );
};
