import { Box, Stack, Text } from '@chakra-ui/react';
import { Callout } from '@renderer/components/ui';
import { useActiveWallet } from '@renderer/hooks/useActiveWallet';
import { useAutoTradingLogs } from '@renderer/hooks/useAutoTradingLogs';
import { useBackendAutoTrading } from '@renderer/hooks/useBackendAutoTrading';
import { useUIPref } from '@renderer/store/preferencesStore';
import { memo, useEffect, useRef, type UIEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { LogLine } from './LogLine';
import { LogsHeader } from './LogsHeader';
import { fontSizeForIndex, isScrolledToBottom, LOGS_TAB_DEFAULT_FONT_SIZE_INDEX } from './logsTabUtils';

const THIN_SCROLLBAR = {
  '&::-webkit-scrollbar': { width: '6px' },
  '&::-webkit-scrollbar-track': { background: 'transparent' },
  '&::-webkit-scrollbar-thumb': {
    background: 'var(--chakra-colors-gray-600)',
    borderRadius: '3px',
  },
};

const LogsTabComponent = () => {
  const { t } = useTranslation();
  const { activeWallet } = useActiveWallet();
  const walletId = activeWallet?.id ?? '';
  const { watcherStatus } = useBackendAutoTrading(walletId);
  const hasActiveWatchers = (watcherStatus?.activeWatchers.length ?? 0) > 0;
  const { logs, clearLogs } = useAutoTradingLogs(walletId, hasActiveWatchers);

  const [fontSizeIndex, setFontSizeIndex] = useUIPref<number>('logsTabFontSizeIndex', LOGS_TAB_DEFAULT_FONT_SIZE_INDEX);
  const [autoScroll, setAutoScroll] = useUIPref<boolean>('logsTabAutoScroll', true);
  const linesRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (autoScroll && linesRef.current) linesRef.current.scrollTop = linesRef.current.scrollHeight;
  }, [logs, autoScroll]);

  const followWhileAtBottom = ({ currentTarget }: UIEvent<HTMLDivElement>): void => {
    setAutoScroll(isScrolledToBottom(currentTarget.scrollTop, currentTarget.scrollHeight, currentTarget.clientHeight));
  };

  if (!walletId) {
    return (
      <Stack gap={3} p={4}>
        <Callout tone="warning" compact>
          {t('trading.portfolio.noWallet')}
        </Callout>
      </Stack>
    );
  }

  return (
    <Stack gap={0} h="full">
      <LogsHeader
        logCount={logs.length}
        fontSizeIndex={fontSizeIndex}
        onFontSizeIndexChange={setFontSizeIndex}
        onClear={clearLogs}
      />

      <Box
        ref={linesRef}
        onScroll={followWhileAtBottom}
        flex={1}
        overflowY="auto"
        bg="bg.subtle"
        px={3}
        py={2}
        css={THIN_SCROLLBAR}
      >
        {logs.length === 0 ? (
          <Text color="fg.muted" fontSize="xs" fontStyle="italic">
            {t('marketSidebar.logs.waiting')}
          </Text>
        ) : (
          logs.map((entry) => <LogLine key={entry.id} entry={entry} fontSize={fontSizeForIndex(fontSizeIndex)} />)
        )}
      </Box>
    </Stack>
  );
};

export const LogsTab = memo(LogsTabComponent);
