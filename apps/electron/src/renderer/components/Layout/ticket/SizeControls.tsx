import { Box, HStack, Text } from '@chakra-ui/react';
import { Button, IconButton, Menu, Slider } from '@renderer/components/ui';
import { useQuickTradeStore } from '@renderer/store/quickTradeStore';
import type { MouseEvent, ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuEllipsisVertical, LuGripVertical, LuMinus, LuPlus } from 'react-icons/lu';
import { LeveragePopover } from '../LeveragePopover';
import { MAX_SIZE_PERCENT, MIN_SIZE_PERCENT, nextSizeStep, previousSizeStep, roundedSizePercent } from './ticketSize';
import { SIZE_PRESETS } from './constants';

export interface TicketHandle {
  showDragHandle?: boolean;
  onDragStart?: (e: MouseEvent) => void;
  isDragging?: boolean;
  onClose?: () => void;
}

interface SizePresetsRowProps extends TicketHandle {
  symbol: string;
  showsLeverage: boolean;
}

export const SizePresetsRow = ({ symbol, showsLeverage, showDragHandle, onDragStart, isDragging, onClose }: SizePresetsRowProps): ReactElement => {
  const { t } = useTranslation();
  const sizePercent = useQuickTradeStore((s) => s.sizePercent);
  const setSizePercent = useQuickTradeStore((s) => s.setSizePercent);

  return (
    <HStack gap={1} alignItems="center">
      {showDragHandle && (
        <Box onMouseDown={onDragStart} cursor={isDragging ? 'grabbing' : 'grab'} display="flex" alignItems="center" px={0.5} color="fg.muted" _hover={{ color: 'fg' }} flexShrink={0}>
          <LuGripVertical size={12} />
        </Box>
      )}
      <HStack gap={1} flex={1}>
        {SIZE_PRESETS.map((pct) => (
          <Button key={pct} size="2xs" fontSize="xs" px={1} minW={0} h="20px" variant="outline" color={sizePercent === pct ? 'accent.solid' : 'fg.muted'} onClick={() => setSizePercent(pct)}>
            {pct}%
          </Button>
        ))}
        {showsLeverage && (
          <Box ml="auto">
            <LeveragePopover symbol={symbol} />
          </Box>
        )}
      </HStack>
      {onClose && (
        <Menu.Root>
          <Menu.Trigger asChild>
            <IconButton size="2xs" variant="outline" color="fg.muted" aria-label={t('common.options')} flexShrink={0} h="20px" minW="20px">
              <LuEllipsisVertical />
            </IconButton>
          </Menu.Trigger>
          <Menu.Positioner>
            <Menu.Content minW="160px">
              <Menu.Item value="close" onClick={onClose}>{t('common.close')}</Menu.Item>
            </Menu.Content>
          </Menu.Positioner>
        </Menu.Root>
      )}
    </HStack>
  );
};

export const SizeSlider = (): ReactElement => {
  const { t } = useTranslation();
  const sizePercent = useQuickTradeStore((s) => s.sizePercent);
  const setSizePercent = useQuickTradeStore((s) => s.setSizePercent);

  const changeSize = (next: number | undefined): void => {
    if (next !== undefined && next !== sizePercent) setSizePercent(next);
  };

  return (
    <HStack gap={1.5} px={0.5}>
      <Slider value={[sizePercent]} onValueChange={([next]) => changeSize(next)} min={MIN_SIZE_PERCENT} max={MAX_SIZE_PERCENT} step={MIN_SIZE_PERCENT} />
      <IconButton size="2xs" variant="outline" aria-label={t('chart.quickTrade.decreaseSize')} onClick={() => changeSize(previousSizeStep(sizePercent))} disabled={sizePercent <= MIN_SIZE_PERCENT} h="20px" minW="20px">
        <LuMinus />
      </IconButton>
      <Text fontSize="xs" color="fg.muted" minW="36px" textAlign="center" lineHeight="1" whiteSpace="nowrap">
        {`${roundedSizePercent(sizePercent)}%`}
      </Text>
      <IconButton size="2xs" variant="outline" aria-label={t('chart.quickTrade.increaseSize')} onClick={() => changeSize(nextSizeStep(sizePercent))} disabled={sizePercent >= MAX_SIZE_PERCENT} h="20px" minW="20px">
        <LuPlus />
      </IconButton>
    </HStack>
  );
};
