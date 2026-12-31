import { Flex, Portal, Text } from '@chakra-ui/react';
import { Menu } from '@renderer/components/ui';
import { useLayoutStore } from '@renderer/store/layoutStore';
import type { ReactElement } from 'react';
import { LuCopy, LuPencil, LuTrash2 } from 'react-icons/lu';

interface LayoutTabProps {
  layoutId: string;
  name: string;
  onRename: () => void;
}

export const LayoutTab = ({ layoutId, name, onRename }: LayoutTabProps): ReactElement => {
  const isActive = useLayoutStore((s) => s.activeLayoutId === layoutId);
  const isOnlyLayout = useLayoutStore((s) => s.layoutPresets.length <= 1);
  const { setActiveLayout, duplicateLayout, removeLayout } = useLayoutStore.getState();

  return (
    <Menu.Root>
      <Menu.ContextTrigger asChild>
        <Flex
          align="center"
          px={2}
          h="28px"
          cursor="pointer"
          borderBottom="2px solid"
          borderColor={isActive ? 'colorPalette.solid' : 'transparent'}
          _hover={{ bg: 'bg.muted' }}
          onClick={() => setActiveLayout(layoutId)}
          flexShrink={0}
        >
          <Text fontSize="xs" fontWeight={isActive ? 'semibold' : 'normal'} color={isActive ? 'fg' : 'fg.muted'}>
            {name}
          </Text>
        </Flex>
      </Menu.ContextTrigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="140px">
            <Menu.Item value="rename" onClick={onRename}>
              <LuPencil />
              Rename
            </Menu.Item>
            <Menu.Item value="duplicate" onClick={() => duplicateLayout(layoutId)}>
              <LuCopy />
              Duplicate
            </Menu.Item>
            {!isOnlyLayout && (
              <Menu.Item value="delete" onClick={() => removeLayout(layoutId)} color="fg.error">
                <LuTrash2 />
                Delete
              </Menu.Item>
            )}
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  );
};
