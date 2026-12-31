import { Box, Flex, Text } from '@chakra-ui/react';
import type { ReactNode } from 'react';
import { MM } from '@marketmind/tokens';

interface PanelHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
}

export const PanelHeader = ({ title, description, action }: PanelHeaderProps) => (
  <Flex
    justify="space-between"
    align={description ? 'flex-start' : 'center'}
    pb={2}
    borderBottomWidth="1px"
    borderColor="border"
    gap={MM.spacing.inline.gap}
    flexWrap="wrap"
  >
    <Box flex={1} minW={0}>
      <Text
        fontSize={MM.font.sectionTitle.size}
        fontWeight={MM.font.sectionTitle.weight}
        lineHeight={MM.lineHeight.title}
      >
        {title}
      </Text>
      {description && (
        <Text
          fontSize={MM.font.hint.size}
          color="fg.muted"
          mt={0.5}
          lineHeight={MM.lineHeight.hint}
        >
          {description}
        </Text>
      )}
    </Box>
    {action && <Box flexShrink={0}>{action}</Box>}
  </Flex>
);
