import { Box, Flex, HStack } from '@chakra-ui/react';
import { IconButton } from '@marketmind/ui';
import { GridEditOverlay } from './GridEditOverlay';
import { TooltipWrapper } from './Tooltip';
import { memo, useCallback, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LuMaximize2, LuMinimize2, LuMinus } from 'react-icons/lu';

export type GridWindowState = 'normal' | 'minimized' | 'maximized';

interface GridWindowProps {
  id: string;
  windowState: GridWindowState;
  isFocused: boolean;
  showFocusBorder?: boolean;
  header: ReactNode;
  children: ReactNode;
  onFocus: (id: string) => void;
  onMinimize: (id: string) => void;
  onMaximize: (id: string) => void;
  onRestore: (id: string) => void;
  onClose?: (id: string) => void;
  editMode?: boolean;
}

export const GridWindow = memo(({
  id,
  windowState,
  isFocused,
  showFocusBorder = true,
  header,
  children,
  onFocus,
  onMinimize,
  onMaximize,
  onRestore,
  onClose,
  editMode = false,
}: GridWindowProps) => {
  const { t } = useTranslation();
  const isMaximized = windowState === 'maximized';

  const handleFocus = useCallback(() => onFocus(id), [onFocus, id]);

  const handleMinimize = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    onMinimize(id);
  }, [onMinimize, id]);

  const handleToggleMaximize = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    if (isMaximized) onRestore(id);
    else onMaximize(id);
  }, [onMaximize, onRestore, id, isMaximized]);

  const handleOverlayClose = useCallback((closeId: string) => onClose?.(closeId), [onClose]);

  return (
    <Flex
      direction="column"
      h="100%"
      position="relative"
      borderWidth="1px"
      borderColor={isFocused && showFocusBorder && !editMode ? 'accent.solid' : 'border'}
      borderRadius="sm"
      overflow="hidden"
      onMouseDown={handleFocus}
    >
      <Flex
        className={editMode ? undefined : 'panel-drag-handle'}
        align="center"
        justify="space-between"
        h="24px"
        minH="24px"
        px={1}
        bg="transparent"
        borderBottom="1px solid"
        borderColor="border"
        cursor={editMode ? 'default' : 'grab'}
        userSelect="none"
      >
        <Box flex={1} overflow="hidden">
          {header}
        </Box>
        <HStack gap={0} flexShrink={0}>
          <TooltipWrapper label={t('common.minimize')} showArrow>
            <IconButton aria-label={t('common.minimize')} size="2xs" variant="ghost" onClick={handleMinimize}>
              <LuMinus />
            </IconButton>
          </TooltipWrapper>
          <TooltipWrapper label={isMaximized ? t('common.restore') : t('common.maximize')} showArrow>
            <IconButton aria-label={isMaximized ? t('common.restore') : t('common.maximize')} size="2xs" variant="ghost" onClick={handleToggleMaximize}>
              {isMaximized ? <LuMinimize2 /> : <LuMaximize2 />}
            </IconButton>
          </TooltipWrapper>
        </HStack>
      </Flex>
      <Box flex={1} overflow="hidden">
        {children}
      </Box>
      {editMode && onClose && (
        <GridEditOverlay panelId={id} onClose={handleOverlayClose} />
      )}
    </Flex>
  );
});

GridWindow.displayName = 'GridWindow';
