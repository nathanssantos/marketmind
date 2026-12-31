import { Box } from '@chakra-ui/react';
import type { ReactNode, RefObject } from 'react';
import type { ListPlacement } from './select-placement';

const LIST_FRAME = {
  bg: 'bg.panel',
  border: '1px solid',
  borderColor: 'border',
  borderRadius: 'md',
  shadow: 'lg',
  overflowY: 'auto',
} as const;

interface DropdownProps {
  dropdownRef: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}

export const PortalledList = ({ dropdownRef, placement, textStyle, children }: DropdownProps & {
  placement: ListPlacement;
  textStyle?: { fontSize: string; lineHeight: string };
}) => (
  <Box
    ref={dropdownRef}
    position="fixed"
    top={placement.top}
    bottom={placement.bottom}
    left={placement.left}
    width={placement.width}
    maxH={placement.maxHeight}
    zIndex={99999}
    {...LIST_FRAME}
    {...textStyle}
  >
    {children}
  </Box>
);

export const InlineList = ({ dropdownRef, openUpwards, children }: DropdownProps & { openUpwards: boolean }) => (
  <Box
    ref={dropdownRef}
    position="absolute"
    top={openUpwards ? 'auto' : '100%'}
    bottom={openUpwards ? '100%' : 'auto'}
    left={0}
    width="100%"
    maxH="400px"
    zIndex={1}
    mt={openUpwards ? 0 : 2}
    mb={openUpwards ? 2 : 0}
    {...LIST_FRAME}
  >
    {children}
  </Box>
);
