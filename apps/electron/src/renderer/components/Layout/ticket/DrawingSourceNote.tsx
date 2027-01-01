import { Flex, Text } from '@chakra-ui/react';
import type { PositionSide } from '@marketmind/types';
import { Button } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

interface DrawingSourceNoteProps {
  source: PositionSide;
  onClear: () => void;
}

export const DrawingSourceNote = ({ source, onClear }: DrawingSourceNoteProps): ReactElement => {
  const { t } = useTranslation();
  const tool = source === 'LONG' ? t('chart.tools.longPosition') : t('chart.tools.shortPosition');

  return (
    <Flex align="center" justify="space-between" px={1} py={0.5} bg="bg.muted" borderRadius="sm" gap={2}>
      <Text fontSize="2xs" color="fg.muted">
        {t('chart.quickTrade.fromDrawing', { tool })}
      </Text>
      <Button size="2xs" fontSize="2xs" h="16px" variant="ghost" color="fg.muted" onClick={onClear}>{t('common.clear')}</Button>
    </Flex>
  );
};
