import { Box, Stack } from '@chakra-ui/react';
import type { DialogControlProps, TradingProfile } from '@marketmind/types';
import { Badge, CollapsibleSection, DialogShell } from '@renderer/components/ui';
import { useUserIndicators } from '@renderer/hooks';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { ConfluenceEditor } from './ConfluenceEditor';
import { ProfileBasicInfoSection } from './ProfileBasicInfoSection';
import { DIRECTION_MODE_OPTIONS, MODE_KEYS, TRADING_MODE_OPTIONS } from './profileEditorConstants';
import { ProfileFibEntrySection } from './ProfileFibEntrySection';
import { ProfileFiltersSection } from './ProfileFiltersSection';
import { OverrideSelect } from './ProfileOverrideFields';
import { ProfileRiskSection } from './ProfileRiskSection';
import { ProfileSection } from './ProfileSection';
import { ProfileSetupsSection } from './ProfileSetupsSection';
import { ProfileTrailingStopSection } from './ProfileTrailingStopSection';
import { useProfileEditorForm } from './useProfileEditorForm';

interface ProfileEditorDialogProps extends DialogControlProps {
  profile: TradingProfile | null;
}

export const ProfileEditorDialog = ({ isOpen, onClose, profile }: ProfileEditorDialogProps): ReactElement => {
  const { t } = useTranslation();
  const form = useProfileEditorForm(profile, isOpen, onClose);
  const { draft, changeDraft, overrideActions } = form;
  const { indicators: availableIndicators } = useUserIndicators();

  return (
    <DialogShell
      isOpen={isOpen}
      onClose={onClose}
      size="xl"
      title={form.isEditing ? t('tradingProfiles.editProfile') : t('tradingProfiles.createProfile')}
      onSubmit={() => void form.handleSubmit()}
      submitLabel={form.isEditing ? t('common.save') : t('tradingProfiles.create')}
      submitDisabled={!form.canSubmit}
      isLoading={form.isSubmitting}
      bodyPadding={0}
    >
      <Box p={4}>
        <Stack gap={2}>
          <ProfileBasicInfoSection form={form} />

          <ProfileSection
            title={t('tradingProfiles.sections.tradingMode')}
            description={t('tradingProfiles.sections.tradingModeDescription')}
            activeOverrides={overrideActions.countActive(MODE_KEYS)}
          >
            <OverrideSelect
              actions={overrideActions}
              name="tradingMode"
              label={t('tradingProfiles.overrides.tradingMode')}
              fallback="auto"
              options={TRADING_MODE_OPTIONS}
              size="xs"
            />
            <OverrideSelect
              actions={overrideActions}
              name="directionMode"
              label={t('tradingProfiles.overrides.directionMode')}
              fallback="auto"
              options={DIRECTION_MODE_OPTIONS}
              size="xs"
            />
          </ProfileSection>

          <ProfileSetupsSection form={form} />

          <CollapsibleSection
            title={t('tradingProfiles.sections.confluence')}
            description={t('tradingProfiles.sections.confluenceDescription')}
            badge={
              <Badge size="sm" colorPalette={draft.confluenceConditions.length > 0 ? 'blue' : 'gray'}>
                {draft.confluenceConditions.length}
              </Badge>
            }
            size="lg"
            variant="static"
          >
            <ConfluenceEditor
              conditions={draft.confluenceConditions}
              availableIndicators={availableIndicators}
              onChange={(confluenceConditions) => changeDraft({ confluenceConditions })}
              isSaving={form.isSubmitting}
            />
          </CollapsibleSection>

          <ProfileFiltersSection actions={overrideActions} />
          <ProfileFibEntrySection actions={overrideActions} />
          <ProfileTrailingStopSection actions={overrideActions} />
          <ProfileRiskSection actions={overrideActions} draft={draft} onDraftChange={changeDraft} />
        </Stack>
      </Box>
    </DialogShell>
  );
};
