import { Box, Stack, Text } from '@chakra-ui/react';
import { Badge, Tabs } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { SETTINGS_GROUPS, SETTINGS_GROUP_LABEL_KEYS, SETTINGS_TAB_DEFS, type SettingsTabDef } from './constants';

const TABS_BY_GROUP = SETTINGS_GROUPS.map((group) => ({
  group,
  tabs: SETTINGS_TAB_DEFS.filter((tab) => tab.group === group && (!tab.devOnly || import.meta.env.DEV)),
}));

const SettingsTabTrigger = ({ id, icon: Icon, labelKey, devOnly }: SettingsTabDef): ReactElement => {
  const { t } = useTranslation();

  return (
    <Tabs.Trigger
      value={id}
      data-testid={`settings-tab-${id}`}
      justifyContent="flex-start"
      gap={2}
      px={3}
      py={1.5}
      fontSize="sm"
      fontWeight="normal"
      borderRadius="md"
      w="100%"
      _selected={{
        bg: 'bg.emphasized',
        color: 'fg',
        fontWeight: 'medium',
      }}
    >
      <Icon />
      <Text>{t(labelKey)}</Text>
      {devOnly && (
        <Badge size="xs" px={1.5} colorPalette="orange" ml="auto">
          DEV
        </Badge>
      )}
    </Tabs.Trigger>
  );
};

export const SettingsRail = (): ReactElement => {
  const { t } = useTranslation();

  return (
    <Box
      w="220px"
      flexShrink={0}
      borderRight="1px solid"
      borderColor="border"
      bg="bg.subtle"
      overflowY="auto"
      py={3}
      px={2}
      data-testid="settings-rail"
    >
      <Stack gap={4}>
        {TABS_BY_GROUP.map(({ group, tabs }) => (
          <Box key={group}>
            <Text
              fontSize="2xs"
              fontWeight="bold"
              color="fg.muted"
              textTransform="uppercase"
              letterSpacing="wider"
              px={3}
              mb={1}
            >
              {t(SETTINGS_GROUP_LABEL_KEYS[group])}
            </Text>
            <Tabs.List border="none" gap={0.5} display="flex" flexDirection="column">
              {tabs.map((tab) => <SettingsTabTrigger key={tab.id} {...tab} />)}
            </Tabs.List>
          </Box>
        ))}
      </Stack>
    </Box>
  );
};
