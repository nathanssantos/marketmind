import { Box } from '@chakra-ui/react';
import { TooltipWrapper } from '@renderer/components/ui';
import { useOnChange } from '@renderer/hooks/useOnChange';
import { memo, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { StreamHealthStatus } from '@renderer/hooks/useStreamHealth';

const HIDE_DEBOUNCE_MS = 3_000;
const DOT_SIZE_PX = 8;

interface StreamHealthDotProps {
  readonly status: StreamHealthStatus;
}

function StreamHealthDotComponent({ status }: StreamHealthDotProps) {
  const { t } = useTranslation();
  const isDegraded = status === 'degraded';
  const [isLingering, setIsLingering] = useState(false);
  useOnChange([isDegraded], () => setIsLingering(!isDegraded));

  useEffect(() => {
    if (!isLingering) return;
    const id = setTimeout(() => setIsLingering(false), HIDE_DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [isLingering]);

  if (!isDegraded && !isLingering) return null;

  const tooltipLabel = `${t('chart.streamHealth.degradedTitle')}\n${t('chart.streamHealth.degradedDescription')}`;

  return (
    <TooltipWrapper label={tooltipLabel} placement="bottom">
      <Box
        data-testid="stream-health-dot"
        width={`${DOT_SIZE_PX}px`}
        height={`${DOT_SIZE_PX}px`}
        borderRadius="full"
        bg="orange.solid"
        flexShrink={0}
        animation="pulse 2s ease-in-out infinite"
        css={{
          '@keyframes pulse': {
            '0%, 100%': { opacity: 1 },
            '50%': { opacity: 0.5 },
          },
        }}
      />
    </TooltipWrapper>
  );
}

export const StreamHealthDot = memo(StreamHealthDotComponent);
