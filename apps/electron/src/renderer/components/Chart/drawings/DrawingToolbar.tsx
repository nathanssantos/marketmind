import { Box, HStack } from '@chakra-ui/react';
import type { Drawing } from '@marketmind/chart-studies';
import { isFilledShape } from '@marketmind/chart-studies';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { useDrawingStore, compositeKey } from '@renderer/store/drawingStore';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuLock, LuLockOpen, LuSettings, LuTrash2 } from 'react-icons/lu';
import { DrawingPropertiesDialog } from './DrawingPropertiesDialog';
import { ColorControls, LineWidthControls, ShapePartControls, TextStyleControls, ToolbarButton, ToolbarSeparator } from './DrawingToolbarControls';

const PROPERTIES_DIALOG_TYPES = new Set<Drawing['type']>(['horizontalLine']);

interface DrawingToolbarProps {
  manager: CanvasManager | null;
  symbol: string;
  interval: string;
}

export const DrawingToolbar = ({ manager, symbol, interval }: DrawingToolbarProps) => {
  const { t } = useTranslation();
  const selectedDrawingId = useDrawingStore(s => s.selectedDrawingId);
  const key = compositeKey(symbol, interval);
  const drawings = useDrawingStore(s => s.drawingsByKey[key]);
  const [propertiesOpen, setPropertiesOpen] = useState(false);

  const selectedDrawing = useMemo(() => drawings?.find(d => d.id === selectedDrawingId) ?? null, [drawings, selectedDrawingId]);

  const updateDrawing = useCallback((updates: Partial<Drawing>, gesture?: string): void => {
    if (!selectedDrawingId) return;
    useDrawingStore.getState().updateDrawing(selectedDrawingId, updates, { gesture });
    manager?.markDirty('overlays');
  }, [selectedDrawingId, manager]);

  const handleDelete = useCallback(() => {
    if (!selectedDrawingId) return;
    useDrawingStore.getState().deleteDrawing(selectedDrawingId, symbol, interval);
  }, [selectedDrawingId, symbol, interval]);

  const handleToggleLock = useCallback(() => {
    updateDrawing({ locked: !selectedDrawing?.locked });
  }, [selectedDrawing?.locked, updateDrawing]);

  if (!selectedDrawing || !manager) return null;

  const isLocked = selectedDrawing.locked;

  return (
    <Box
      position="absolute"
      top="8px"
      left="50%"
      transform="translateX(-50%)"
      zIndex={20}
      bg="bg.panel"
      border="1px solid"
      borderColor="border"
      borderRadius="md"
      px={1.5}
      py={1}
      boxShadow="md"
      onMouseDown={(e) => e.stopPropagation()}
    >
      <HStack gap={1}>
        <ColorControls drawing={selectedDrawing} onUpdate={updateDrawing} />
        <ToolbarSeparator />
        <LineWidthControls drawing={selectedDrawing} onUpdate={updateDrawing} />
        {isFilledShape(selectedDrawing) && <ShapePartControls drawing={selectedDrawing} onUpdate={updateDrawing} />}
        {selectedDrawing.type === 'text' && <TextStyleControls drawing={selectedDrawing} onUpdate={updateDrawing} />}
        <ToolbarSeparator />

        {PROPERTIES_DIALOG_TYPES.has(selectedDrawing.type) && (
          <ToolbarButton
            label={t('chart.drawingToolbar.properties')}
            onClick={() => setPropertiesOpen(true)}
            data-testid="drawing-toolbar-properties"
          >
            <LuSettings />
          </ToolbarButton>
        )}
        <ToolbarButton label={t(isLocked ? 'chart.drawingToolbar.unlock' : 'chart.drawingToolbar.lock')} isActive={isLocked} onClick={handleToggleLock}>
          {isLocked ? <LuLock /> : <LuLockOpen />}
        </ToolbarButton>
        <ToolbarButton label={t('chart.drawingToolbar.delete')} colorPalette="red" onClick={handleDelete} disabled={isLocked}>
          <LuTrash2 />
        </ToolbarButton>
      </HStack>

      <DrawingPropertiesDialog
        isOpen={propertiesOpen}
        onClose={() => setPropertiesOpen(false)}
        drawing={selectedDrawing}
        manager={manager}
      />
    </Box>
  );
};
