import type { ScreenerResponse } from '@marketmind/types';
import { Flex, HStack, Text } from '@chakra-ui/react';
import { Button } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuRefreshCw, LuSave } from 'react-icons/lu';

interface ScreenerFooterProps {
  results: ScreenerResponse | undefined;
  onRefresh: () => void;
  isRefreshing: boolean;
  onSave: () => void;
  canSave: boolean;
}

export const ScreenerFooter = ({ results, onRefresh, isRefreshing, onSave, canSave }: ScreenerFooterProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <Flex justify="space-between" align="center" w="100%">
      <HStack gap={2}>
        {results && (
          <Text fontSize="2xs" color="fg.muted">
            {t('screener.footer.results', {
              matched: results.totalMatched,
              scanned: results.totalSymbolsScanned,
              time: results.executionTimeMs,
            })}
          </Text>
        )}
      </HStack>
      <HStack gap={2}>
        <Button size="2xs" variant="ghost" onClick={onRefresh} disabled={isRefreshing}>
          <LuRefreshCw />
          {t('screener.actions.refresh')}
        </Button>
        <Button size="2xs" variant="outline" onClick={onSave} disabled={!canSave}>
          <LuSave />
          {t('screener.actions.save')}
        </Button>
      </HStack>
    </Flex>
  );
};
