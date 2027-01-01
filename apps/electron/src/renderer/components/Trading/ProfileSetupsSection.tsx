import { Box, Flex, SimpleGrid, Spinner, Stack, Text } from '@chakra-ui/react';
import { Badge, Checkbox, CollapsibleSection } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { TestedTimeframesBadge } from './TestedTimeframesBadge';
import type { ProfileEditorForm } from './useProfileEditorForm';

interface ProfileSetupsSectionProps {
  form: ProfileEditorForm;
}

const countColor = (enabled: number, available: number): string => {
  if (enabled === available) return 'green';
  return enabled > 0 ? 'blue' : 'red';
};

const SetupList = ({ form }: ProfileSetupsSectionProps): ReactElement => {
  const { t } = useTranslation();
  const { availableSetups, isLoadingSetups, draft, handleToggleSetup } = form;

  if (isLoadingSetups) {
    return (
      <Flex justify="center" py={4}>
        <Spinner size="sm" />
      </Flex>
    );
  }

  if (availableSetups.length === 0) {
    return (
      <Box p={4} textAlign="center">
        <Text fontSize="sm" color="fg.muted">
          {t('setupConfig.noStrategiesAvailable')}
        </Text>
      </Box>
    );
  }

  return (
    <SimpleGrid columns={{ base: 1, md: 2 }} gap={2}>
      {availableSetups.map(({ id, testedTimeframes }) => {
        const isEnabled = draft.enabledSetupTypes.includes(id);
        return (
          <Box
            key={id}
            p={2}
            bg="bg.muted"
            borderRadius="md"
            borderLeft="3px solid"
            borderColor={isEnabled ? 'trading.profit' : 'border'}
            cursor="pointer"
            _hover={{ bg: 'bg.subtle' }}
            onClick={() => handleToggleSetup(id)}
          >
            <Checkbox checked={isEnabled} onCheckedChange={() => handleToggleSetup(id)}>
              <Flex align="center" gap={2}>
                <Text fontSize="sm">{t(`tradingProfiles.setups.${id}`, id)}</Text>
                <TestedTimeframesBadge timeframes={testedTimeframes} />
              </Flex>
            </Checkbox>
          </Box>
        );
      })}
    </SimpleGrid>
  );
};

export const ProfileSetupsSection = ({ form }: ProfileSetupsSectionProps): ReactElement => {
  const { t } = useTranslation();
  const enabledCount = form.draft.enabledSetupTypes.length;
  const availableCount = form.availableSetups.length;

  return (
    <CollapsibleSection
      title={t('tradingProfiles.fields.enabledSetups')}
      description={t('tradingProfiles.sections.setupsDescription')}
      defaultOpen
      badge={
        <Badge size="sm" colorPalette={countColor(enabledCount, availableCount)}>
          {enabledCount}/{availableCount}
        </Badge>
      }
      size="lg"
      variant="static"
    >
      <Stack gap={4}>
        <Box>
          <Checkbox checked={form.areAllSetupsEnabled} onCheckedChange={form.handleToggleAll}>
            <Text fontWeight="semibold" fontSize="sm">
              {t('setupConfig.toggleAll')}
            </Text>
          </Checkbox>
        </Box>
        <SetupList form={form} />
      </Stack>
    </CollapsibleSection>
  );
};
