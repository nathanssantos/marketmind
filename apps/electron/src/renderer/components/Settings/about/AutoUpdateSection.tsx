import { Box, HStack, Text } from '@chakra-ui/react';
import { Badge, Button, FormSection, Slider } from '@renderer/components/ui';
import { DEFAULT_AUTO_UPDATE_SETTINGS } from '@/renderer/constants/defaults';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuRefreshCw } from 'react-icons/lu';
import { SettingSwitchRow } from '../SettingSwitchRow';
import { useAutoUpdateSettings } from './useAutoUpdateSettings';

const STATUS_BADGES: Partial<Record<ReturnType<typeof useAutoUpdateSettings>['status'], { colorPalette: string; textKey: string }>> = {
  available: { colorPalette: 'blue', textKey: 'about.update.available' },
  'not-available': { colorPalette: 'green', textKey: 'about.update.upToDate' },
  downloaded: { colorPalette: 'orange', textKey: 'about.update.readyToInstall' },
  checking: { colorPalette: 'gray', textKey: 'settings.autoUpdate.checking' },
};

export const AutoUpdateSection = (): ReactElement => {
  const { t } = useTranslation();
  const settings = useAutoUpdateSettings();
  const statusBadge = STATUS_BADGES[settings.status];
  const isChecking = settings.status === 'checking';

  return (
    <FormSection
      title={t('settings.autoUpdate.title')}
      description={t('settings.autoUpdate.description')}
      action={
        <HStack gap={2}>
          {statusBadge && (
            <Badge colorPalette={statusBadge.colorPalette} size="xs">
              {t(statusBadge.textKey, { version: settings.updateInfo?.version })}
            </Badge>
          )}
          <Button size="2xs" variant="outline" onClick={settings.resetToDefaults}>
            <LuRefreshCw />
            {t('settings.resetToDefaults')}
          </Button>
        </HStack>
      }
    >
      <SettingSwitchRow
        label={t('settings.autoUpdate.checkAutomatically')}
        helper={t('settings.autoUpdate.checkAutomaticallyDescription')}
        checked={settings.isAutoCheckOn}
        onCheckedChange={settings.changeAutoCheck}
        testId="updates-auto-check"
      />

      {settings.isAutoCheckOn && (
        <Box>
          <Text fontSize="xs" mb={1.5} id="settings-update-interval-label">
            {t('settings.autoUpdate.checkInterval', { hours: settings.intervalHours })}
          </Text>
          <Slider
            value={[settings.intervalHours]}
            onValueChange={([hours = DEFAULT_AUTO_UPDATE_SETTINGS.updateCheckInterval]) => settings.changeInterval(hours)}
            min={1}
            max={168}
            step={1}
            aria-label={t('settings.autoUpdate.checkAutomatically')}
          />
        </Box>
      )}

      <SettingSwitchRow
        label={t('settings.autoUpdate.downloadAutomatically')}
        helper={t('settings.autoUpdate.downloadAutomaticallyDescription')}
        checked={settings.isAutoDownloadOn}
        onCheckedChange={settings.changeAutoDownload}
        testId="updates-auto-download"
      />

      <Button
        size="xs"
        variant="outline"
        onClick={() => void settings.checkForUpdates()}
        disabled={isChecking}
        loading={isChecking}
        data-testid="updates-check-now"
      >
        <LuRefreshCw />
        {t('settings.autoUpdate.checkNow')}
      </Button>
    </FormSection>
  );
};
