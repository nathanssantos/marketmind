import { Flex, Text } from '@chakra-ui/react';
import type { FrontendLogEntry } from '@renderer/hooks/useAutoTradingLogs';
import { memo } from 'react';

const LEVEL_COLORS: Record<FrontendLogEntry['level'], string> = {
  info: 'fg.muted',
  warn: 'trading.warning',
  error: 'trading.loss',
  debug: 'accent.solid',
};

interface LogLineProps {
  entry: FrontendLogEntry;
  fontSize: number;
}

export const LogLine = memo(({ entry, fontSize }: LogLineProps) => {
  const time = new Date(entry.timestamp).toLocaleTimeString('en-US', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  return (
    <Flex
      gap={1}
      fontSize={`${fontSize}px`}
      fontFamily="mono"
      lineHeight="1.4"
      py="1px"
      _hover={{ bg: 'whiteAlpha.50' }}
    >
      <Text color="fg.muted" flexShrink={0}>{time}</Text>
      <Text flexShrink={0}>{entry.emoji}</Text>
      {entry.symbol && (
        <Text color="cyan.fg" fontWeight="medium" flexShrink={0}>
          [{entry.symbol}]
        </Text>
      )}
      <Text color={LEVEL_COLORS[entry.level]} wordBreak="break-word">
        {entry.message}
      </Text>
    </Flex>
  );
});

LogLine.displayName = 'LogLine';
