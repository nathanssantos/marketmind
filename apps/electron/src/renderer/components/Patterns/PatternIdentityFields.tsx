import { HStack, Stack, Text } from '@chakra-ui/react';
import type { PatternDefinition, PatternSentiment } from '@marketmind/trading-core';
import { Field, Input, Select, Textarea, type SelectOption } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { PatternFormSectionProps } from './patternForm';

const CATEGORIES: SelectOption[] = [
  { value: 'reversal-single', label: 'Reversal — single bar' },
  { value: 'reversal-multi', label: 'Reversal — multi bar' },
  { value: 'continuation', label: 'Continuation' },
  { value: 'indecision', label: 'Indecision' },
];

const SENTIMENTS: SelectOption[] = [
  { value: 'bullish', label: 'Bullish' },
  { value: 'bearish', label: 'Bearish' },
  { value: 'neutral', label: 'Neutral' },
];

const BAR_COUNTS: SelectOption[] = [
  { value: '1', label: '1 bar' },
  { value: '2', label: '2 bars' },
  { value: '3', label: '3 bars' },
  { value: '4', label: '4 bars' },
  { value: '5', label: '5 bars' },
];

export const PatternIdentityFields = ({ form, onChange }: PatternFormSectionProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <Stack gap={3}>
      <Text fontSize="sm" fontWeight="semibold">{t('chart.patterns.dialog.identity')}</Text>
      <Field label={t('chart.patterns.dialog.label')} required>
        <Input
          value={form.label}
          onChange={(e) => onChange({ label: e.target.value })}
          placeholder="My Custom Pattern"
        />
      </Field>
      <HStack gap={3} align="flex-start">
        <Field label={t('chart.patterns.dialog.category')}>
          <Select
            value={form.category}
            onChange={(category) => onChange({ category: category as PatternDefinition['category'] })}
            options={CATEGORIES}
          />
        </Field>
        <Field label={t('chart.patterns.dialog.sentiment')}>
          <Select
            value={form.sentiment}
            onChange={(sentiment) => onChange({ sentiment: sentiment as PatternSentiment })}
            options={SENTIMENTS}
          />
        </Field>
        <Field label={t('chart.patterns.dialog.bars')}>
          <Select
            value={String(form.bars)}
            onChange={(bars) => onChange({ bars: Number(bars) as PatternDefinition['bars'] })}
            options={BAR_COUNTS}
          />
        </Field>
      </HStack>
      <Field label={t('chart.patterns.dialog.description')}>
        <Textarea
          value={form.description}
          onChange={(e) => onChange({ description: e.target.value })}
          rows={2}
          placeholder="Bullish reversal at support — long lower wick, small body near the top."
        />
      </Field>
    </Stack>
  );
};
