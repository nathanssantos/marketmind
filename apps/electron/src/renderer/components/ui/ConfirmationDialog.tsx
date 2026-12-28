import { Text, VStack } from '@chakra-ui/react';
import { type ReactNode, useLayoutEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@marketmind/ui';
import {
  DialogBackdrop,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogPositioner,
  DialogRoot,
  DialogTitle,
} from '@marketmind/ui';

interface ConfirmationDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  colorPalette?: 'red' | 'blue' | 'green' | 'orange';
  isLoading?: boolean;
  isDestructive?: boolean;
  ignoreHeldEnter?: boolean;
}

export const ConfirmationDialog = ({
  isOpen,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel,
  cancelLabel,
  colorPalette,
  isLoading = false,
  isDestructive = false,
  ignoreHeldEnter = false,
}: ConfirmationDialogProps) => {
  const { t } = useTranslation();

  const resolvedColorPalette = colorPalette ?? (isDestructive ? 'red' : undefined);

  const handleOpenChange = (e: { open: boolean }) => {
    if (!e.open && !isLoading) onClose();
  };

  const handleConfirm = () => {
    onConfirm();
  };

  useLayoutEffect(() => {
    if (!isOpen || isLoading) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (ignoreHeldEnter && e.repeat) return;
        onConfirm();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isLoading, onConfirm, ignoreHeldEnter]);

  return (
    <DialogRoot open={isOpen} onOpenChange={handleOpenChange} size="sm">
      <DialogBackdrop />
      <DialogPositioner>
        <DialogContent>
          <DialogHeader px={4} pt={4}>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>

          {description && (
            <DialogBody px={4} py={2}>
              <VStack align="start" gap={2}>
                {typeof description === 'string' ? (
                  <Text fontSize="sm" color="fg.muted">
                    {description}
                  </Text>
                ) : (
                  description
                )}
              </VStack>
            </DialogBody>
          )}

          <DialogFooter px={4} py={4}>
            <Button size="2xs" variant="ghost" onClick={onClose} disabled={isLoading} px={3}>
              {cancelLabel ?? t('common.cancel')}
            </Button>
            <Button
              size="2xs"
              variant={resolvedColorPalette ? 'solid' : 'outline'}
              colorPalette={resolvedColorPalette}
              onClick={handleConfirm}
              loading={isLoading}
              px={3}
            >
              {confirmLabel ?? (isDestructive ? t('common.delete') : t('common.save'))}
            </Button>
          </DialogFooter>
        </DialogContent>
      </DialogPositioner>
    </DialogRoot>
  );
};
