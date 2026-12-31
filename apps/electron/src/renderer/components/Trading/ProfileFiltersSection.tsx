import { HStack, SimpleGrid, Stack, Text } from '@chakra-ui/react';
import { Field, NumberInput, Switch } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { ALL_FILTER_KEYS } from './profileEditorConstants';
import { NumberOverrideField, OverrideRow, OverrideSwitch } from './ProfileOverrideFields';
import { isOverrideOn, type ProfileOverrideActions } from './profileOverrides';
import { ProfileSection } from './ProfileSection';

interface ProfileFiltersSectionProps {
  actions: ProfileOverrideActions;
}

const FILTER_TITLES = 'settings.algorithmicAutoTrading.filters';

const GroupTitle = ({ children }: { children: string }): ReactElement => (
  <Text fontSize="xs" fontWeight="bold" color="fg.muted" textTransform="uppercase">
    {children}
  </Text>
);

interface ObvLookbackFieldProps extends ProfileFiltersSectionProps {
  name: string;
  label: string;
}

const ObvLookbackField = ({ actions, name, label }: ObvLookbackFieldProps): ReactElement => {
  const lookback = actions.overrides[name];

  return (
    <Field label={label}>
      <NumberInput
        size="sm"
        value={typeof lookback === 'number' ? lookback : ''}
        onChange={({ target }) => {
          if (target.value) actions.setOverride(name, Number(target.value));
          else actions.clearOverride(name);
        }}
        min={5}
        max={200}
        px={3}
      />
    </Field>
  );
};

const ObvCheckRow = ({ actions }: ProfileFiltersSectionProps): ReactElement => {
  const { t } = useTranslation();
  const { overrides, isActive, setOverride, toggleOverride } = actions;

  return (
    <OverrideRow
      label={t('tradingProfiles.overrides.obvCheck')}
      isActive={isActive('useObvCheckLong') || isActive('useObvCheckShort')}
      onToggle={(checked) => {
        toggleOverride('useObvCheckLong', true)(checked);
        toggleOverride('useObvCheckShort', true)(checked);
      }}
    >
      <Stack gap={2}>
        <HStack gap={4}>
          <Switch
            checked={isOverrideOn(overrides, 'useObvCheckLong')}
            onCheckedChange={(checked) => setOverride('useObvCheckLong', checked)}
            size="sm"
          >
            <Text fontSize="xs">{t('analytics.long')}</Text>
          </Switch>
          <Switch
            checked={isOverrideOn(overrides, 'useObvCheckShort')}
            onCheckedChange={(checked) => setOverride('useObvCheckShort', checked)}
            size="sm"
          >
            <Text fontSize="xs">{t('analytics.short')}</Text>
          </Switch>
        </HStack>
        <SimpleGrid columns={2} gap={2}>
          <ObvLookbackField
            actions={actions}
            name="volumeFilterObvLookbackLong"
            label={t('tradingProfiles.overrides.obvLookbackLong')}
          />
          <ObvLookbackField
            actions={actions}
            name="volumeFilterObvLookbackShort"
            label={t('tradingProfiles.overrides.obvLookbackShort')}
          />
        </SimpleGrid>
      </Stack>
    </OverrideRow>
  );
};

export const ProfileFiltersSection = ({ actions }: ProfileFiltersSectionProps): ReactElement => {
  const { t } = useTranslation();

  const renderSwitch = (name: string, title: string): ReactElement => (
    <OverrideSwitch actions={actions} name={name} label={t(`${FILTER_TITLES}.${title}.title`)} />
  );

  return (
    <ProfileSection
      title={t('tradingProfiles.sections.filters')}
      description={t('tradingProfiles.sections.filtersDescription')}
      activeOverrides={actions.countActive(ALL_FILTER_KEYS)}
    >
      <GroupTitle>{t('tradingProfiles.sections.filtersTrend')}</GroupTitle>
      {renderSwitch('useTrendFilter', 'trend')}
      {renderSwitch('useAdxFilter', 'adx')}
      {renderSwitch('useDirectionFilter', 'direction')}
      {renderSwitch('useSuperTrendFilter', 'supertrend')}

      <GroupTitle>{t('tradingProfiles.sections.filtersMomentum')}</GroupTitle>
      {renderSwitch('useStochasticFilter', 'stochastic')}
      {renderSwitch('useStochasticRecoveryFilter', 'stochasticRecovery')}
      {renderSwitch('useMomentumTimingFilter', 'momentumTiming')}
      {renderSwitch('useStochasticHtfFilter', 'stochasticHtf')}
      {renderSwitch('useStochasticRecoveryHtfFilter', 'stochasticRecoveryHtf')}

      <GroupTitle>{t('tradingProfiles.sections.filtersStructure')}</GroupTitle>
      <OverrideSwitch actions={actions} name="useChoppinessFilter" label={t(`${FILTER_TITLES}.choppiness.title`)}>
        <SimpleGrid columns={2} gap={2}>
          <NumberOverrideField
            actions={actions}
            name="choppinessThresholdHigh"
            label={t('tradingProfiles.overrides.choppinessThresholdHigh')}
            fallback={61.8}
            min={30}
            max={80}
            step={0.1}
          />
          <NumberOverrideField
            actions={actions}
            name="choppinessThresholdLow"
            label={t('tradingProfiles.overrides.choppinessThresholdLow')}
            fallback={38.2}
            min={20}
            max={60}
            step={0.1}
          />
        </SimpleGrid>
      </OverrideSwitch>
      {renderSwitch('useVwapFilter', 'vwap')}
      {renderSwitch('useMarketRegimeFilter', 'marketRegime')}
      {renderSwitch('useBollingerSqueezeFilter', 'bollingerSqueeze')}
      {renderSwitch('useFvgFilter', 'fvg')}

      <GroupTitle>{t('tradingProfiles.sections.filtersVolume')}</GroupTitle>
      {renderSwitch('useVolumeFilter', 'volume')}
      <ObvCheckRow actions={actions} />

      <GroupTitle>{t('tradingProfiles.sections.filtersCorrelation')}</GroupTitle>
      {renderSwitch('useBtcCorrelationFilter', 'btcCorrelation')}
      {renderSwitch('useFundingFilter', 'funding')}
      {renderSwitch('useMtfFilter', 'mtf')}

      <GroupTitle>{t('tradingProfiles.sections.filtersScoring')}</GroupTitle>
      <OverrideSwitch actions={actions} name="useConfluenceScoring" label={t(`${FILTER_TITLES}.confluence.title`)}>
        <NumberOverrideField
          actions={actions}
          name="confluenceMinScore"
          label={t(`${FILTER_TITLES}.confluence.minScore`)}
          fallback={50}
          min={0}
          max={100}
        />
      </OverrideSwitch>
      <OverrideSwitch actions={actions} name="useCooldown" label={t('tradingProfiles.overrides.cooldown')}>
        <NumberOverrideField
          actions={actions}
          name="cooldownMinutes"
          label={t('tradingProfiles.overrides.cooldownMinutes')}
          fallback={60}
          min={1}
          max={1440}
        />
      </OverrideSwitch>
    </ProfileSection>
  );
};
