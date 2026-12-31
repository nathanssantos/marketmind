import { Flex, Text } from '@chakra-ui/react';
import { IconButton } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuMinus, LuPlus, LuTrash2 } from 'react-icons/lu';
import { clampFontSizeIndex, LOGS_TAB_FONT_SIZE_STEPS } from './logsTabUtils';

interface LogsHeaderProps {
  logCount: number;
  fontSizeIndex: number;
  onFontSizeIndexChange: (index: number) => void;
  onClear: () => void;
}

export const LogsHeader = ({ logCount, fontSizeIndex, onFontSizeIndexChange, onClear }: LogsHeaderProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <Flex
      justify="space-between"
      align="center"
      wrap="wrap"
      gap={2}
      px={3}
      py={2}
      bg="bg.subtle"
      borderBottom="1px solid"
      borderColor="border"
    >
      <Flex align="center" gap={2}>
        <Text fontSize="sm" fontWeight="bold" color="fg.muted">
          {t('marketSidebar.logs.title')}
        </Text>
        <Text fontSize="xs" color="fg.muted">
          ({logCount})
        </Text>
      </Flex>

      <Flex gap={1}>
        <IconButton
          aria-label={t('autoTrading.console.decreaseFont')}
          size="2xs"
          variant="ghost"
          onClick={() => onFontSizeIndexChange(clampFontSizeIndex(fontSizeIndex - 1))}
          disabled={fontSizeIndex === 0}
        >
          <LuMinus />
        </IconButton>
        <IconButton
          aria-label={t('autoTrading.console.increaseFont')}
          size="2xs"
          variant="ghost"
          onClick={() => onFontSizeIndexChange(clampFontSizeIndex(fontSizeIndex + 1))}
          disabled={fontSizeIndex === LOGS_TAB_FONT_SIZE_STEPS.length - 1}
        >
          <LuPlus />
        </IconButton>
        <IconButton
          aria-label={t('autoTrading.console.clear')}
          size="2xs"
          variant="ghost"
          onClick={onClear}
        >
          <LuTrash2 />
        </IconButton>
      </Flex>
    </Flex>
  );
};
