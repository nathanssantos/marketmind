import { Box, HStack, Text } from '@chakra-ui/react';
import { Field, NumberInput, Switch } from '@renderer/components/ui';
import { getAutoTradeSizeLimit } from '@renderer/utils/autoTradeSizeLimit';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { RISK_KEYS } from './profileEditorConstants';
import { NumberOverrideField, OverrideSlider, OverrideSwitch } from './ProfileOverrideFields';
import { numberOverride, type ProfileOverrideActions } from './profileOverrides';
import { ProfileSection } from './ProfileSection';
import type { ProfileDraft } from './useProfileEditorForm';

const DEFAULT_POSITION_SIZE_PERCENT = 5;

interface ProfileRiskSectionProps {
  actions: ProfileOverrideActions;
  draft: ProfileDraft;
  onDraftChange: (changes: Partial<ProfileDraft>) => void;
}

interface OwnLimitProps {
  label: string;
  description: string;
  isOn: boolean;
  onToggle: (isOn: boolean) => void;
  limitLabel: string;
  limit: number | undefined;
  onLimitChange: (limit: number | undefined) => void;
  max: number;
}

const OwnLimit = ({ label, description, isOn, onToggle, limitLabel, limit, onLimitChange, max }: OwnLimitProps): ReactElement => (
  <>
    <HStack justify="space-between">
      <Box>
        <Text fontSize="sm" fontWeight="medium">
          {label}
        </Text>
        <Text fontSize="xs" color="fg.muted">
          {description}
        </Text>
      </Box>
      <Switch checked={isOn} onCheckedChange={onToggle} />
    </HStack>
    {isOn && (
      <Field label={limitLabel}>
        <NumberInput
          size="sm"
          value={limit ?? ''}
          onChange={({ target }) => onLimitChange(target.value ? Number(target.value) : undefined)}
          min={1}
          max={max}
          px={3}
        />
      </Field>
    )}
  </>
);

export const ProfileRiskSection = ({ actions, draft, onDraftChange }: ProfileRiskSectionProps): ReactElement => {
  const { t } = useTranslation();
  const { overridePositionSize, maxPositionSize, overrideConcurrentPositions, maxConcurrentPositions } = draft;

  const sizeLimit = getAutoTradeSizeLimit(overridePositionSize ? maxPositionSize : undefined);
  const defaultSizePercent = Math.min(DEFAULT_POSITION_SIZE_PERCENT, sizeLimit);
  const ownLimits = [overridePositionSize, overrideConcurrentPositions].filter(Boolean).length;

  return (
    <ProfileSection
      title={t('tradingProfiles.sections.riskManagement')}
      description={t('tradingProfiles.sections.riskManagementDescription')}
      activeOverrides={actions.countActive(RISK_KEYS) + ownLimits}
    >
      <OwnLimit
        label={t('tradingProfiles.fields.overrideMaxPosition')}
        description={t('tradingProfiles.fields.overrideMaxPositionDescription')}
        isOn={overridePositionSize}
        onToggle={(isOn) => onDraftChange({ overridePositionSize: isOn, ...(isOn ? {} : { maxPositionSize: undefined }) })}
        limitLabel={t('tradingProfiles.fields.maxPositionSize')}
        limit={maxPositionSize}
        onLimitChange={(limit) => onDraftChange({ maxPositionSize: limit })}
        max={100}
      />
      <OwnLimit
        label={t('tradingProfiles.fields.overrideMaxConcurrent')}
        description={t('tradingProfiles.fields.overrideMaxConcurrentDescription')}
        isOn={overrideConcurrentPositions}
        onToggle={(isOn) => onDraftChange({ overrideConcurrentPositions: isOn, ...(isOn ? {} : { maxConcurrentPositions: undefined }) })}
        limitLabel={t('tradingProfiles.fields.maxConcurrentPositions')}
        limit={maxConcurrentPositions}
        onLimitChange={(limit) => onDraftChange({ maxConcurrentPositions: limit })}
        max={10}
      />
      <OverrideSlider
        actions={actions}
        name="positionSizePercent"
        label={t('tradingProfiles.overrides.positionSizePercent')}
        fallback={defaultSizePercent}
        value={Math.min(numberOverride(actions.overrides, 'positionSizePercent', defaultSizePercent), sizeLimit)}
        min={0.3}
        max={sizeLimit}
      />
      <OverrideSwitch
        actions={actions}
        name="maxDrawdownEnabled"
        label={t('watcherManager.riskManagement.maxDrawdown.title')}
      >
        <NumberOverrideField
          actions={actions}
          name="maxDrawdownPercent"
          label={t('tradingProfiles.overrides.maxDrawdownPercent')}
          fallback={10}
          min={0.3}
          max={50}
          step={0.1}
        />
      </OverrideSwitch>
      <OverrideSlider
        actions={actions}
        name="dailyLossLimit"
        label={t('tradingProfiles.overrides.dailyLossLimit')}
        fallback={5}
        min={0.3}
        max={25}
      />
      <OverrideSwitch
        actions={actions}
        name="maxRiskPerStopEnabled"
        label={t('watcherManager.riskManagement.maxRiskPerStop.title')}
      >
        <NumberOverrideField
          actions={actions}
          name="maxRiskPerStopPercent"
          label={t('tradingProfiles.overrides.maxRiskPerStopPercent')}
          fallback={2}
          min={0.1}
          max={10}
          step={0.1}
        />
      </OverrideSwitch>
    </ProfileSection>
  );
};
