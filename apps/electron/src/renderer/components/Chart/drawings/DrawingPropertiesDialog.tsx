import { Box, Stack, Text } from '@chakra-ui/react';
import { Field as ChakraField } from '@chakra-ui/react/field';
import { FormDialog, Input } from '@renderer/components/ui';
import { useDrawingStore } from '@renderer/store/drawingStore';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import type { Drawing } from '@marketmind/chart-studies';
import type { DialogControlProps } from '@marketmind/types';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

interface DrawingPropertiesDialogProps extends DialogControlProps {
  drawing: Drawing | null;
  manager: CanvasManager | null;
}

export const DrawingPropertiesDialog = ({
  isOpen,
  onClose,
  drawing,
  manager,
}: DrawingPropertiesDialogProps) => {
  const { t } = useTranslation();

  if (!drawing) return null;

  const titleKey = `chart.drawingProperties.${drawing.type}.title`;

  return (
    <FormDialog
      isOpen={isOpen}
      onClose={onClose}
      title={t(titleKey)}
      hideFooter
      size="sm"
    >
      <Stack gap={3}>
        {drawing.type === 'horizontalLine' ? (
          <HorizontalLineProperties drawing={drawing} manager={manager} onClose={onClose} />
        ) : (
          <Box>
            <Text fontSize="sm" color="fg.muted">
              {t('chart.drawingProperties.notImplemented')}
            </Text>
          </Box>
        )}
      </Stack>
    </FormDialog>
  );
};

interface HorizontalLinePropertiesProps {
  drawing: Drawing & { type: 'horizontalLine'; price: number };
  manager: CanvasManager | null;
  onClose: () => void;
}

const HorizontalLineProperties = ({ drawing, manager, onClose }: HorizontalLinePropertiesProps) => {
  const { t } = useTranslation();
  const [priceInput, setPriceInput] = useState(String(drawing.price));

  useEffect(() => {
    setPriceInput(String(drawing.price));
  }, [drawing.price]);

  const commit = useCallback(() => {
    const parsed = parseFloat(priceInput);
    if (!Number.isFinite(parsed)) {
      setPriceInput(String(drawing.price));
      return;
    }
    if (parsed === drawing.price) return;
    useDrawingStore.getState().updateDrawing(drawing.id, { price: parsed });
    manager?.markDirty('overlays');
  }, [priceInput, drawing.id, drawing.price, manager]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter') {
        commit();
        onClose();
      }
    },
    [commit, onClose],
  );

  return (
    <ChakraField.Root>
      <ChakraField.Label fontSize="xs" color="fg.muted">
        {t('chart.drawingProperties.horizontalLine.price')}
      </ChakraField.Label>
      <Input
        type="number"
        step="any"
        value={priceInput}
        onChange={(e) => setPriceInput(e.target.value)}
        onBlur={commit}
        onKeyDown={handleKeyDown}
        autoFocus
      />
    </ChakraField.Root>
  );
};
