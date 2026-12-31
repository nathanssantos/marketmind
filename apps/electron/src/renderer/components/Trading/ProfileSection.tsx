import { Box, Stack } from '@chakra-ui/react';
import { CollapsibleSection } from '@renderer/components/ui';
import type { ReactElement, ReactNode } from 'react';

interface ProfileSectionProps {
  title: string;
  description: string;
  activeOverrides: number;
  children: ReactNode;
}

const OverrideBadge = ({ count }: { count: number }): ReactElement | null => {
  if (count === 0) return null;
  return (
    <Box
      px={2}
      py={0.5}
      bg="blue.subtle"
      color="blue.fg"
      borderRadius="full"
      fontSize="xs"
      fontWeight="medium"
    >
      {count}
    </Box>
  );
};

export const ProfileSection = ({ title, description, activeOverrides, children }: ProfileSectionProps): ReactElement => (
  <CollapsibleSection
    title={title}
    description={description}
    badge={<OverrideBadge count={activeOverrides} />}
    size="lg"
    variant="static"
  >
    <Stack gap={4}>{children}</Stack>
  </CollapsibleSection>
);
