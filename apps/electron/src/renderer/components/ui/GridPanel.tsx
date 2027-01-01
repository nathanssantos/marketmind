import { Box, Flex } from '@chakra-ui/react';
import { memo, type ReactNode } from 'react';
import { GridEditOverlay } from './GridEditOverlay';

const DRAG_HANDLE = { className: 'panel-drag-handle', cursor: 'grab' };

interface GridPanelProps {
  id: string;
  header?: ReactNode;
  isHighlighted?: boolean;
  editMode: boolean;
  onFocus: (id: string) => void;
  onClose: (id: string) => void;
  children: ReactNode;
}

export const GridPanel = memo(({ id, header, isHighlighted = false, editMode, onFocus, onClose, children }: GridPanelProps) => (
  <Flex
    direction="column"
    h="100%"
    position="relative"
    bg="bg.panel"
    borderWidth="1px"
    borderColor={isHighlighted && !editMode ? 'accent.solid' : 'border'}
    borderRadius="sm"
    overflow="hidden"
    onMouseDown={() => onFocus(id)}
    data-panel-id={id}
  >
    {header !== undefined && (
      <Flex
        align="center"
        justify="space-between"
        h="24px"
        minH="24px"
        px={1}
        borderBottom="1px solid"
        borderColor="border"
        userSelect="none"
        {...(editMode ? {} : DRAG_HANDLE)}
      >
        {header}
      </Flex>
    )}
    <Box flex={1} overflow="hidden" {...(header === undefined && !editMode ? DRAG_HANDLE : {})}>
      {children}
    </Box>
    {editMode && <GridEditOverlay panelId={id} onClose={onClose} />}
  </Flex>
));

GridPanel.displayName = 'GridPanel';
