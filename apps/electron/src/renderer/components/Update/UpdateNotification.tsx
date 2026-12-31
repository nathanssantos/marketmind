import { Box, HStack, Stack, Text } from '@chakra-ui/react';
import { Button, ProgressBar, ProgressRoot } from '@renderer/components/ui';
import { useAutoUpdate } from '@renderer/hooks/useAutoUpdate';
import { BYTES_PER_MB } from '@shared/constants/units';
import type { UpdateProgress } from '@shared/types/platformBridge';
import { useOnChange } from '@renderer/hooks/useOnChange';
import { useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

const toMegabytes = (bytes: number): string => (bytes / BYTES_PER_MB).toFixed(2);
const formatBytes = (bytes: number): string => `${toMegabytes(bytes)} MB`;
const formatSpeed = (bytesPerSecond: number): string => `${toMegabytes(bytesPerSecond)} MB/s`;

interface UpdateHeadingProps {
  title: string;
  detail: string;
  titleColor?: string;
  children?: ReactNode;
}

const UpdateHeading = ({ title, detail, titleColor, children }: UpdateHeadingProps): ReactElement => (
  <Box>
    <Text fontSize="lg" fontWeight="bold" color={titleColor}>
      {title}
    </Text>
    <Text fontSize="sm" color="fg.muted">
      {detail}
    </Text>
    {children}
  </Box>
);

const ReleaseNotes = ({ notes }: { notes: string }): ReactElement => (
  <Box
    maxH="100px"
    overflowY="auto"
    bg="bg.muted"
    p={2}
    borderRadius="sm"
    fontSize="sm"
  >
    <Text whiteSpace="pre-wrap">{notes}</Text>
  </Box>
);

const DownloadProgress = ({ progress }: { progress: UpdateProgress }): ReactElement => {
  const { t } = useTranslation();

  return (
    <Box>
      <ProgressRoot value={progress.percent} size="sm">
        <ProgressBar />
      </ProgressRoot>
      <HStack justify="space-between" mt={1}>
        <Text fontSize="xs" color="fg.muted">
          {t('update.percent', { percent: progress.percent })}
        </Text>
        <Text fontSize="xs" color="fg.muted">
          {formatBytes(progress.transferred)} / {formatBytes(progress.total)}
        </Text>
        <Text fontSize="xs" color="fg.muted">
          {t('update.downloadSpeed', { speed: formatSpeed(progress.bytesPerSecond) })}
        </Text>
      </HStack>
    </Box>
  );
};

export const UpdateNotification = (): ReactElement | null => {
  const { t } = useTranslation();
  const { status, updateInfo, progress, error, currentVersion, downloadUpdate, installUpdate } = useAutoUpdate();
  const [isDismissed, setIsDismissed] = useState(false);

  useOnChange([status], () => setIsDismissed(false));

  const dismissButton = (label: string): ReactElement => (
    <Button size="sm" variant="ghost" onClick={() => setIsDismissed(true)}>
      {label}
    </Button>
  );

  const contentOf: Partial<Record<typeof status, () => ReactElement>> = {
    available: () => (
      <>
        <UpdateHeading title={t('update.available')} detail={t('update.version', { version: updateInfo?.version })}>
          {currentVersion && (
            <Text fontSize="xs" color="fg.muted">
              {t('update.currentVersion', { version: currentVersion })}
            </Text>
          )}
        </UpdateHeading>
        {updateInfo?.releaseNotes && <ReleaseNotes notes={updateInfo.releaseNotes} />}
        <HStack gap={2}>
          <Button size="sm" variant="outline" onClick={() => void downloadUpdate()}>
            {t('update.downloadUpdate')}
          </Button>
          {dismissButton(t('update.later'))}
        </HStack>
      </>
    ),
    downloading: () => (
      <>
        <UpdateHeading title={t('update.downloading')} detail={t('update.version', { version: updateInfo?.version })} />
        {progress && <DownloadProgress progress={progress} />}
      </>
    ),
    downloaded: () => (
      <>
        <UpdateHeading title={t('update.ready')} detail={t('update.downloadedVersion', { version: updateInfo?.version })} />
        <HStack gap={2}>
          <Button size="sm" colorPalette="green" onClick={() => void installUpdate()}>
            {t('update.restartAndInstall')}
          </Button>
          {dismissButton(t('update.later'))}
        </HStack>
      </>
    ),
    error: () => (
      <>
        <UpdateHeading title={t('update.error')} titleColor="red.fg" detail={error?.message ?? ''} />
        {dismissButton(t('common.dismiss'))}
      </>
    ),
  };

  const renderContent = contentOf[status];
  if (!renderContent || isDismissed) return null;

  return (
    <Box
      position="fixed"
      top={4}
      right={4}
      width="400px"
      bg="bg.panel"
      borderRadius="md"
      borderWidth="1px"
      borderColor="border"
      p={4}
      shadow="lg"
      zIndex={9999}
    >
      <Stack gap={3}>{renderContent()}</Stack>
    </Box>
  );
};
