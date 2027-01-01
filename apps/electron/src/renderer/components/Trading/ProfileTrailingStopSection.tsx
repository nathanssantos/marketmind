import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { TRAILING_PERCENT_RANGES, WALLET_TRAILING_DEFAULTS } from '@renderer/constants/defaults';
import { ACTIVATION_MODE_OPTIONS, TRAILING_DISTANCE_MODE_OPTIONS, TRAILING_KEYS, TRAILING_MODE_OPTIONS } from './profileEditorConstants';
import { OverrideSelect, OverrideSwitch, RatioOverrideSlider } from './ProfileOverrideFields';
import type { ProfileOverrideActions } from './profileOverrides';
import { ProfileSection } from './ProfileSection';

interface ProfileTrailingStopSectionProps {
  actions: ProfileOverrideActions;
}

export const ProfileTrailingStopSection = ({ actions }: ProfileTrailingStopSectionProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <ProfileSection
      title={t('tradingProfiles.sections.trailingStop')}
      description={t('tradingProfiles.sections.trailingStopDescription')}
      activeOverrides={actions.countActive(TRAILING_KEYS)}
    >
      <OverrideSwitch actions={actions} name="trailingStopEnabled" label={t('watcherManager.trailingStop.enabled')} />
      <OverrideSelect
        actions={actions}
        name="trailingStopMode"
        label={t('tradingProfiles.overrides.trailingStopMode')}
        fallback="local"
        options={TRAILING_MODE_OPTIONS}
      />
      <RatioOverrideSlider
        actions={actions}
        name="trailingActivationPercentLong"
        label={t('watcherManager.trailingStop.activationLong')}
        fallbackRatio={WALLET_TRAILING_DEFAULTS.activationLong}
        percentRange={TRAILING_PERCENT_RANGES.activation}
      />
      <RatioOverrideSlider
        actions={actions}
        name="trailingActivationPercentShort"
        label={t('watcherManager.trailingStop.activationShort')}
        fallbackRatio={WALLET_TRAILING_DEFAULTS.activationShort}
        percentRange={TRAILING_PERCENT_RANGES.activation}
      />
      <RatioOverrideSlider
        actions={actions}
        name="trailingDistancePercentLong"
        label={t('watcherManager.trailingStop.trailingDistanceLong')}
        fallbackRatio={WALLET_TRAILING_DEFAULTS.distanceLong}
        percentRange={TRAILING_PERCENT_RANGES.distance}
      />
      <RatioOverrideSlider
        actions={actions}
        name="trailingDistancePercentShort"
        label={t('watcherManager.trailingStop.trailingDistanceShort')}
        fallbackRatio={WALLET_TRAILING_DEFAULTS.distanceShort}
        percentRange={TRAILING_PERCENT_RANGES.distance}
      />
      <OverrideSelect
        actions={actions}
        name="trailingDistanceMode"
        label={t('watcherManager.trailingStop.stopOffsetMode')}
        fallback="auto"
        options={TRAILING_DISTANCE_MODE_OPTIONS}
      />
      <RatioOverrideSlider
        actions={actions}
        name="trailingStopOffsetPercent"
        label={t('watcherManager.trailingStop.stopOffsetPercent')}
        fallbackRatio={WALLET_TRAILING_DEFAULTS.stopOffset}
        percentRange={TRAILING_PERCENT_RANGES.stopOffset}
      />
      <OverrideSelect
        actions={actions}
        name="trailingActivationModeLong"
        label={t('watcherManager.trailingStop.activationModeLong')}
        fallback="auto"
        options={ACTIVATION_MODE_OPTIONS}
      />
      <OverrideSelect
        actions={actions}
        name="trailingActivationModeShort"
        label={t('watcherManager.trailingStop.activationModeShort')}
        fallback="auto"
        options={ACTIVATION_MODE_OPTIONS}
      />
      <OverrideSwitch actions={actions} name="useAdaptiveTrailing" label={t('watcherManager.trailingStop.adaptiveMode')} />
    </ProfileSection>
  );
};
