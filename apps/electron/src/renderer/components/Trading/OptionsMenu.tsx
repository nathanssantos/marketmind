import { Portal, Text } from '@chakra-ui/react';
import { IconButton, Menu } from '@renderer/components/ui';
import type { ReactElement, ReactNode } from 'react';
import { BsThreeDotsVertical } from 'react-icons/bs';

export interface MenuOption {
  value: string;
  label: string;
  icon: ReactNode;
  onSelect: () => void;
  isDestructive?: boolean;
  isDisabled?: boolean;
  hasDividerBelow?: boolean;
}

interface OptionsMenuProps {
  id?: string;
  label: string;
  options: MenuOption[];
  minW: string;
  triggerSize?: '2xs' | 'xs';
  isCompact?: boolean;
  fontSize?: string;
  isDisabled?: boolean;
}

const COMFORTABLE_ITEM = { px: 4, py: 2.5 };
const COMPACT_ITEM = { px: 3, py: 2 };
const DIVIDER = { borderBottomWidth: '1px', borderColor: 'border' };

export const OptionsMenu = ({
  id,
  label,
  options,
  minW,
  triggerSize = '2xs',
  isCompact = false,
  fontSize,
  isDisabled = false,
}: OptionsMenuProps): ReactElement => (
  <Menu.Root {...(id ? { id } : {})} positioning={{ placement: 'bottom-end' }}>
    <Menu.Trigger asChild>
      <IconButton
        size={triggerSize}
        variant="ghost"
        aria-label={label}
        onClick={(e) => e.stopPropagation()}
        disabled={isDisabled}
      >
        <BsThreeDotsVertical />
      </IconButton>
    </Menu.Trigger>
    <Portal>
      <Menu.Positioner>
        <Menu.Content bg="bg.panel" borderColor="border" shadow="lg" minW={minW} zIndex={99999} css={{ padding: 0 }}>
          {options.map((option) => (
            <Menu.Item
              key={option.value}
              value={option.value}
              onClick={option.onSelect}
              {...(isCompact ? COMPACT_ITEM : COMFORTABLE_ITEM)}
              {...(option.isDestructive ? { color: 'red.fg' } : {})}
              {...(option.hasDividerBelow ? DIVIDER : {})}
              _hover={{ bg: 'bg.muted' }}
              disabled={option.isDisabled}
            >
              {option.icon}
              <Text {...(fontSize ? { fontSize } : {})}>{option.label}</Text>
            </Menu.Item>
          ))}
        </Menu.Content>
      </Menu.Positioner>
    </Portal>
  </Menu.Root>
);
