import { Box } from '@chakra-ui/react';
import { IconButton } from '@marketmind/ui';
import { memo, type MouseEvent as ReactMouseEvent, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { LuTrash2 } from 'react-icons/lu';
import { TooltipWrapper } from './Tooltip';

interface GridEditOverlayProps {
  panelId: string;
  onClose: (panelId: string) => void;
}

export const GridEditOverlay = memo(({ panelId, onClose }: GridEditOverlayProps) => {
  const { t } = useTranslation();

  const handleClose = useCallback(
    (e: ReactMouseEvent) => {
      e.stopPropagation();
      onClose(panelId);
    },
    [onClose, panelId],
  );

  const stopMouseDown = useCallback((e: ReactMouseEvent) => {
    e.stopPropagation();
  }, []);

  return (
    <Box
      className="panel-drag-handle"
      position="absolute"
      inset={0}
      bg="blackAlpha.600"
      backdropFilter="auto"
      backdropBlur="2px"
      zIndex={100}
      cursor="grab"
      _active={{ cursor: 'grabbing' }}
      data-testid={`grid-edit-overlay-${panelId}`}
    >
      <TooltipWrapper label={t('panels.deletePanel')} showArrow>
        <IconButton
          position="absolute"
          top="50%"
          left="50%"
          transform="translate(-50%, -50%)"
          size="md"
          variant="ghost"
          colorPalette="red"
          aria-label={t('panels.deletePanel')}
          onMouseDown={stopMouseDown}
          onClick={handleClose}
          data-testid={`grid-edit-close-${panelId}`}
        >
          <LuTrash2 />
        </IconButton>
      </TooltipWrapper>
    </Box>
  );
});

GridEditOverlay.displayName = 'GridEditOverlay';
