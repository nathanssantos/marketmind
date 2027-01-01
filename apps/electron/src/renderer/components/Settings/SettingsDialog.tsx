import { Box, Flex } from '@chakra-ui/react';
import { DialogShell, LoadingSpinner, Tabs } from '@renderer/components/ui';
import { useDialogMount } from '@renderer/hooks/useDialogMount';
import type { DialogControlProps } from '@marketmind/types';
import type { ChartAppearanceConfig } from '@shared/types/chartAppearance';
import { useOnChange } from '@renderer/hooks/useOnChange';
import { Suspense, lazy, useState, type ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { SettingsRail } from './SettingsRail';
import { DEFAULT_SETTINGS_TAB, SETTINGS_TABS, isSettingsTab, type SettingsTab } from './constants';

interface TabContentProps {
  config: ChartAppearanceConfig;
  onConfigChange: (config: ChartAppearanceConfig) => void;
}

const TAB_CONTENTS: Record<SettingsTab, ComponentType<TabContentProps>> = {
  account: lazy(() => import('./AccountTab').then((m) => ({ default: m.AccountTab }))),
  security: lazy(() => import('./SecurityTab').then((m) => ({ default: m.SecurityTab }))),
  notifications: lazy(() => import('./NotificationsTab').then((m) => ({ default: m.NotificationsTab }))),
  chart: lazy(() => import('./ChartSettingsTab').then((m) => ({ default: m.ChartSettingsTab }))),
  autoTrading: lazy(() => import('./AutoTradingTab').then((m) => ({ default: m.AutoTradingTab }))),
  indicators: lazy(() => import('./IndicatorsTab').then((m) => ({ default: m.IndicatorsTab }))),
  data: lazy(() => import('./DataTab').then((m) => ({ default: m.DataTab }))),
  about: lazy(() => import('./AboutTab').then((m) => ({ default: m.AboutTab }))),
};

interface SettingsDialogProps extends DialogControlProps {
  initialTab?: SettingsTab;
  advancedConfig: ChartAppearanceConfig;
  onAdvancedConfigChange: (config: ChartAppearanceConfig) => void;
}

export const SettingsDialog = ({
  isOpen,
  onClose,
  initialTab,
  advancedConfig,
  onAdvancedConfigChange,
}: SettingsDialogProps) => {
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab ?? DEFAULT_SETTINGS_TAB);
  useDialogMount('SettingsDialog', isOpen);

  useOnChange([isOpen, initialTab], () => {
    if (isOpen && isSettingsTab(initialTab)) setActiveTab(initialTab);
  });

  const ActiveContent = TAB_CONTENTS[activeTab];

  return (
    <DialogShell
      isOpen={isOpen}
      onClose={onClose}
      size="xl"
      title={t('settings.title')}
      description={t('settings.dialogDescription')}
      bodyPadding={0}
      bodyFill
      hideFooter
    >
      <Tabs.Root
        value={activeTab}
        onValueChange={(e) => isSettingsTab(e.value) && setActiveTab(e.value)}
        orientation="vertical"
        variant="subtle"
        flex={1}
        minH={0}
        display="flex"
      >
        <Flex flex={1} minH={0} minW={0}>
          <SettingsRail />
          <Box flex={1} overflowY="auto" data-testid="settings-content">
            <Box px={6} pt={4} pb={10}>
              <Suspense fallback={<LoadingSpinner />}>
                {SETTINGS_TABS.map((tab) => (
                  <Tabs.Content key={tab} value={tab} pt={0} w="100%">
                    {activeTab === tab && <ActiveContent config={advancedConfig} onConfigChange={onAdvancedConfigChange} />}
                  </Tabs.Content>
                ))}
              </Suspense>
            </Box>
          </Box>
        </Flex>
      </Tabs.Root>
    </DialogShell>
  );
};
