import { Box, HStack, Text, VStack } from '@chakra-ui/react';
import { Button, ProgressBar, ProgressRoot } from '@renderer/components/ui';
import { useOnChange } from '@renderer/hooks/useOnChange';
import { TIME_MS, type BacktestProgressPayload } from '@marketmind/types';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

interface BacktestProgressProps {
  progress: BacktestProgressPayload | null;
  onCancel: () => void;
}

const ETA_SMOOTHING_KEEP = 0.7;
const ETA_SMOOTHING_NEW = 0.3;

interface Estimate {
  percent: number;
  etaMs: number | null;
}

const NOTHING_YET: Estimate = { percent: 0, etaMs: null };

const smoothed = (previousMs: number | null, latestMs: number | null): number | null => {
  if (latestMs === null || previousMs === null) return latestMs ?? previousMs;
  return ETA_SMOOTHING_KEEP * previousMs + ETA_SMOOTHING_NEW * latestMs;
};

const estimateAfter = (previous: Estimate, progress: BacktestProgressPayload | null): Estimate => {
  if (!progress) return previous;
  const percent = Math.floor((progress.processed / Math.max(progress.total, 1)) * 100);
  return { percent: Math.max(percent, previous.percent), etaMs: smoothed(previous.etaMs, progress.etaMs) };
};

const formatDuration = (ms: number): { hours: number; minutes: number; seconds: number } => {
  const safe = Math.max(ms, 0);
  return {
    hours: Math.floor(safe / TIME_MS.HOUR),
    minutes: Math.floor((safe % TIME_MS.HOUR) / TIME_MS.MINUTE),
    seconds: Math.floor((safe % TIME_MS.MINUTE) / TIME_MS.SECOND),
  };
};

const formatEta = (ms: number, t: ReturnType<typeof useTranslation>['t']): string => {
  const { hours, minutes, seconds } = formatDuration(ms);
  if (hours > 0) return t('backtest.progress.etaHm', { h: hours, m: minutes });
  if (minutes > 0) return t('backtest.progress.etaMs', { m: minutes, s: seconds });
  return t('backtest.progress.etaS', { s: Math.max(seconds, 1) });
};

const formatElapsed = (ms: number, t: ReturnType<typeof useTranslation>['t']): string => {
  const { hours, minutes, seconds } = formatDuration(ms);
  if (hours > 0) return t('backtest.progress.elapsedHm', { h: hours, m: minutes });
  if (minutes > 0) return t('backtest.progress.elapsedMs', { m: minutes, s: seconds });
  return t('backtest.progress.elapsedS', { s: seconds });
};

export const BacktestProgress = ({ progress, onCancel }: BacktestProgressProps) => {
  const { t } = useTranslation();

  const [now, setNow] = useState(() => Date.now());
  const [shown, setShown] = useState(() => estimateAfter(NOTHING_YET, progress));
  useOnChange([progress], () => setShown((previous) => estimateAfter(previous, progress)));

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), TIME_MS.SECOND);
    return () => clearInterval(interval);
  }, []);

  const elapsedMs = progress ? now - progress.startedAt : 0;

  const phaseLabel = progress
    ? t(`backtest.progress.phase.${progress.phase}`)
    : t('backtest.progress.starting');

  const etaText = progress?.etaMs == null
    ? t('backtest.progress.etaCalculating')
    : formatEta(shown.etaMs ?? progress.etaMs, t);

  return (
    <VStack align="stretch" gap={4} py={4}>
      <VStack align="stretch" gap={2}>
        <HStack justify="space-between">
          <Text fontSize="sm" fontWeight="medium">{phaseLabel}</Text>
          <Text fontSize="xs" color="fg.muted">{shown.percent}%</Text>
        </HStack>
        <ProgressRoot value={shown.percent} max={100} size="md" colorPalette="blue">
          <ProgressBar />
        </ProgressRoot>
      </VStack>

      <HStack justify="space-between" fontSize="xs" color="fg.muted">
        <Box>{formatElapsed(elapsedMs, t)}</Box>
        <Box>{etaText}</Box>
      </HStack>

      <HStack justify="flex-end">
        <Button size="2xs" variant="ghost" onClick={onCancel} px={3}>
          {t('common.cancel')}
        </Button>
      </HStack>
    </VStack>
  );
};
