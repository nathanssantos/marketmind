import { Box, Stack, Text, VStack } from '@chakra-ui/react';
import { ConfirmationDialog, Popover } from '@renderer/components/ui';
import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuArrowUpDown, LuX } from 'react-icons/lu';
import { PositionActionItem } from './PositionActionItem';
import { usePositionActions, type ActionablePosition } from './usePositionActions';

interface PositionActionsPopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchorRect: { x: number; y: number; width: number; height: number } | null;
  symbol: string;
  walletId: string | undefined;
  currentPosition: ActionablePosition | null;
  isSpotAccount?: boolean;
}

export const PositionActionsPopover = memo(({
  open,
  onOpenChange,
  anchorRect,
  symbol,
  walletId,
  currentPosition,
  isSpotAccount = false,
}: PositionActionsPopoverProps) => {
  const { t } = useTranslation();
  const { reverse, isReversing, close, isClosing } = usePositionActions({ symbol, walletId, position: currentPosition, isSpotAccount });
  const [actionToConfirm, setActionToConfirm] = useState<'reverse' | 'close' | null>(null);

  const hasNoPosition = !currentPosition;
  const side = currentPosition?.side?.toUpperCase() ?? '';
  const quantity = currentPosition?.quantity ?? '0';
  const entriesToClose = currentPosition?.entriesToClose ?? 1;
  const closeDescription = t('futures.closePositionConfirmDescription', {
    side,
    quantity: currentPosition?.quantityToClose ?? quantity,
    symbol,
  });

  const run = async (action: () => Promise<boolean>): Promise<void> => {
    const isDone = await action();
    setActionToConfirm(null);
    if (isDone) onOpenChange(false);
  };

  return (
    <>
      <Popover
        open={open}
        onOpenChange={(details) => onOpenChange(details.open)}
        width="200px"
        positioning={{ placement: 'bottom-start', offset: { mainAxis: 8 } }}
        trigger={
          <Box
            data-testid="position-actions-anchor"
            position="absolute"
            left={`${anchorRect?.x ?? 0}px`}
            top={`${anchorRect?.y ?? 0}px`}
            width={`${anchorRect?.width ?? 0}px`}
            height={`${anchorRect?.height ?? 0}px`}
            pointerEvents="none"
          />
        }
      >
        <VStack gap={0} align="stretch" py={1} role="menu" data-testid="position-actions-menu">
          <PositionActionItem
            icon={<LuArrowUpDown />}
            label={t('futures.reversePosition')}
            onClick={() => setActionToConfirm('reverse')}
            disabled={hasNoPosition || isSpotAccount}
            loading={isReversing}
          />
          <PositionActionItem
            icon={<LuX />}
            label={t('futures.closePosition')}
            onClick={() => setActionToConfirm('close')}
            disabled={hasNoPosition}
            loading={isClosing}
          />
        </VStack>
      </Popover>

      <ConfirmationDialog
        isOpen={actionToConfirm === 'reverse'}
        onClose={() => setActionToConfirm(null)}
        onConfirm={() => { void run(reverse); }}
        title={t('futures.reverseConfirmTitle')}
        description={t('futures.reverseConfirmDescription', {
          side,
          quantity,
          symbol,
          newSide: side === 'LONG' ? 'SHORT' : 'LONG',
        })}
        confirmLabel={t('futures.reversePosition')}
        colorPalette="blue"
        isLoading={isReversing}
      />

      <ConfirmationDialog
        isOpen={actionToConfirm === 'close'}
        onClose={() => setActionToConfirm(null)}
        onConfirm={() => { void run(close); }}
        title={t('futures.closePositionConfirmTitle')}
        description={entriesToClose > 1 ? (
          <Stack gap={2}>
            <Text fontSize="sm" color="fg.muted">{closeDescription}</Text>
            <Text fontSize="sm" color="fg.muted">{t('trading.dialogs.chartClose.message.allEntries', { count: entriesToClose, symbol })}</Text>
          </Stack>
        ) : closeDescription}
        confirmLabel={t('futures.closePosition')}
        colorPalette="red"
        isLoading={isClosing}
      />
    </>
  );
});

PositionActionsPopover.displayName = 'PositionActionsPopover';
