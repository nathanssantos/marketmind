import { Box, HStack } from '@chakra-ui/react';
import { useLayoutStore } from '@renderer/store/layoutStore';
import { memo } from 'react';
import { AddPanelMenu } from './AddPanelMenu';
import { OrganizeGridMenu } from './OrganizeGridMenu';

export const GridEditFloatingActions = memo(() => {
  const gridEditMode = useLayoutStore((s) => s.gridEditMode);
  if (!gridEditMode) return null;

  return (
    <Box
      position="absolute"
      bottom={6}
      right={6}
      zIndex={101}
      bg="bg.panel"
      borderWidth="1px"
      borderColor="border"
      borderRadius="md"
      p={1}
      shadow="md"
      data-testid="grid-edit-floating-actions"
    >
      <HStack gap={1}>
        <AddPanelMenu />
        <OrganizeGridMenu />
      </HStack>
    </Box>
  );
});

GridEditFloatingActions.displayName = 'GridEditFloatingActions';
