import { Portal, Text } from '@chakra-ui/react';
import { MenuContent, MenuItem, MenuPositioner, MenuRoot, MenuTrigger } from '@chakra-ui/react/menu';
import { IconButton } from '@renderer/components/ui';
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
  <MenuRoot {...(id ? { id } : {})} positioning={{ placement: 'bottom-end' }}>
    <MenuTrigger asChild>
      <IconButton
        size={triggerSize}
        variant="ghost"
        aria-label={label}
        onClick={(e) => e.stopPropagation()}
        disabled={isDisabled}
      >
        <BsThreeDotsVertical />
      </IconButton>
    </MenuTrigger>
    <Portal>
      <MenuPositioner>
        <MenuContent bg="bg.panel" borderColor="border" shadow="lg" minW={minW} zIndex={99999} p={0}>
          {options.map((option) => (
            <MenuItem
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
            </MenuItem>
          ))}
        </MenuContent>
      </MenuPositioner>
    </Portal>
  </MenuRoot>
);
