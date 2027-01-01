import { Stack } from '@chakra-ui/react';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Tabs } from '../ui';
import { CreateCustomSymbolForm } from './CreateCustomSymbolForm';
import { CustomSymbolList } from './CustomSymbolList';

export const CustomSymbolsTab = memo(() => {
  const { t } = useTranslation();

  return (
    <Stack gap={4}>
      <Tabs.Root defaultValue="list" variant="line" size="sm">
        <Tabs.List>
          <Tabs.Trigger value="list" px={3} py={1.5}>
            {t('customSymbols.myIndices')}
          </Tabs.Trigger>
          <Tabs.Trigger value="create" px={3} py={1.5}>
            {t('customSymbols.createNew')}
          </Tabs.Trigger>
        </Tabs.List>

        <Tabs.Content value="list">
          <CustomSymbolList />
        </Tabs.Content>
        <Tabs.Content value="create">
          <CreateCustomSymbolForm />
        </Tabs.Content>
      </Tabs.Root>
    </Stack>
  );
});

CustomSymbolsTab.displayName = 'CustomSymbolsTab';
