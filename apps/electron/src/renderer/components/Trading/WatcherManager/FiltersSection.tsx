import { Box, Grid, Stack, Text } from '@chakra-ui/react';
import { FormSection, Separator } from '@renderer/components/ui';
import { Fragment, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { FILTER_GROUPS, type FilterSwitch } from './filterGroups';
import { FilterToggle } from './FilterToggle';
import { SliderWithValue } from './SliderWithValue';
import type { WatcherConfig } from './types';

export interface FiltersSectionProps {
  config: WatcherConfig | undefined;
  onFilterToggle: (filterKey: string, value: boolean) => void;
  isPending: boolean;
  confluenceMinScore: number;
  onConfluenceMinScoreChange: (value: number) => void;
}

const FILTER_TEXTS = 'settings.algorithmicAutoTrading.filters';

const DIRECTION_EXCEPTIONS = [
  { field: 'enableLongInBearMarket', textKey: 'direction.enableLongInBear' },
  { field: 'enableShortInBullMarket', textKey: 'direction.enableShortInBull' },
] as const;

type FilterDetailsProps = Omit<FiltersSectionProps, 'config'> & { config: WatcherConfig };

const DirectionExceptions = ({ config, onFilterToggle, isPending }: FilterDetailsProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <Grid templateColumns="repeat(2, 1fr)" gap={3}>
      {DIRECTION_EXCEPTIONS.map(({ field, textKey }) => (
        <FilterToggle
          key={field}
          label={t(`${FILTER_TEXTS}.${textKey}`)}
          description={t(`${FILTER_TEXTS}.${textKey}Description`)}
          checked={config[field] ?? false}
          onChange={(value) => onFilterToggle(field, value)}
          disabled={isPending}
        />
      ))}
    </Grid>
  );
};

const ConfluenceMinScore = ({ confluenceMinScore, onConfluenceMinScoreChange }: FilterDetailsProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <>
      <Text fontSize="sm" fontWeight="medium" mb={1}>
        {t(`${FILTER_TEXTS}.confluence.minScore`)}
      </Text>
      <Text fontSize="xs" color="fg.muted" mb={2}>
        {t(`${FILTER_TEXTS}.confluence.minScoreDescription`)}
      </Text>
      <SliderWithValue
        value={confluenceMinScore}
        onChange={onConfluenceMinScoreChange}
        min={0}
        max={100}
        step={1}
        shownValue={`${confluenceMinScore}`}
        valueWidth="40px"
      />
    </>
  );
};

export const FiltersSection = (props: FiltersSectionProps): ReactElement => {
  const { t } = useTranslation();
  const { config, onFilterToggle, isPending } = props;

  const detailsOf = ({ field }: FilterSwitch): ReactNode => {
    if (!config?.[field]) return null;
    if (field === 'useDirectionFilter') return <DirectionExceptions {...props} config={config} />;
    if (field === 'useConfluenceScoring') return <ConfluenceMinScore {...props} config={config} />;
    return null;
  };

  return (
    <FormSection title={t(`${FILTER_TEXTS}.title`)} description={t(`${FILTER_TEXTS}.description`)}>
      <Stack gap={4}>
        {FILTER_GROUPS.map(({ titleKey, filters }) => (
          <Fragment key={titleKey ?? 'general'}>
            {titleKey && (
              <>
                <Separator />
                <Text fontSize="sm" fontWeight="semibold" color="fg.muted">
                  {t(`${FILTER_TEXTS}.${titleKey}`)}
                </Text>
              </>
            )}
            <Grid templateColumns="repeat(2, 1fr)" gap={4}>
              {filters.map((filter) => {
                const { field, textKey, isFuturesOnly } = filter;
                const details = detailsOf(filter);
                return (
                  <Fragment key={field}>
                    <FilterToggle
                      label={t(`${FILTER_TEXTS}.${textKey}.title`)}
                      description={t(`${FILTER_TEXTS}.${textKey}.description`)}
                      checked={config?.[field] ?? false}
                      onChange={(value) => onFilterToggle(field, value)}
                      disabled={isPending}
                      tag={isFuturesOnly ? t('common.futuresOnly') : undefined}
                    />
                    {details && <Box gridColumn="span 2">{details}</Box>}
                  </Fragment>
                );
              })}
            </Grid>
          </Fragment>
        ))}
      </Stack>
    </FormSection>
  );
};
