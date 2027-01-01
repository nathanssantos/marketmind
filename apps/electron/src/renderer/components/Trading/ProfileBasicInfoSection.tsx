import { Box, HStack, Stack, Text } from '@chakra-ui/react';
import { CollapsibleSection, Field, Input, Switch, Textarea } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { ProfileEditorForm } from './useProfileEditorForm';

interface ProfileBasicInfoSectionProps {
  form: ProfileEditorForm;
}

export const ProfileBasicInfoSection = ({ form }: ProfileBasicInfoSectionProps): ReactElement => {
  const { t } = useTranslation();
  const { draft, changeDraft, isEditing } = form;

  return (
    <CollapsibleSection
      title={t('tradingProfiles.sections.basicInfo')}
      description={t('tradingProfiles.sections.basicInfoDescription')}
      defaultOpen
      size="lg"
      variant="static"
    >
      <Stack gap={4}>
        <Field label={t('tradingProfiles.fields.name')} required={isEditing}>
          <Input
            size="xs"
            value={draft.name}
            onChange={(e) => changeDraft({ name: e.target.value })}
            placeholder={t('tradingProfiles.placeholders.name')}
            maxLength={100}
            px={3}
          />
        </Field>
        <Field label={t('tradingProfiles.fields.description')}>
          <Textarea
            size="xs"
            value={draft.description}
            onChange={(e) => changeDraft({ description: e.target.value })}
            placeholder={t('tradingProfiles.placeholders.description')}
            maxLength={500}
            rows={2}
            px={3}
          />
        </Field>
        <HStack justify="space-between">
          <Box>
            <Text fontSize="sm" fontWeight="medium">
              {t('tradingProfiles.fields.setAsDefault')}
            </Text>
            <Text fontSize="xs" color="fg.muted">
              {t('tradingProfiles.fields.setAsDefaultDescription')}
            </Text>
          </Box>
          <Switch checked={draft.isDefault} onCheckedChange={(isDefault) => changeDraft({ isDefault })} />
        </HStack>
      </Stack>
    </CollapsibleSection>
  );
};
