import { HStack, Stack, Text } from '@chakra-ui/react';
import type { PatternDefinition, PatternSentiment } from '@marketmind/trading-core';
import { Field, Input, Select, Textarea } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { PatternFormSectionProps } from './patternForm';

const CATEGORIES: PatternDefinition['category'][] = ['reversal-single', 'reversal-multi', 'continuation', 'indecision'];
const SENTIMENTS: PatternSentiment[] = ['bullish', 'bearish', 'neutral'];
const MAX_BAR_COUNT = 5;
const BAR_COUNTS = Array.from({ length: MAX_BAR_COUNT }, (_, index) => index + 1);

export const PatternIdentityFields = ({ form, onChange }: PatternFormSectionProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <Stack gap={3}>
      <Text fontSize="sm" fontWeight="semibold">{t('chart.patterns.dialog.identity')}</Text>
      <Field label={t('chart.patterns.dialog.label')} required>
        <Input
          value={form.label}
          onChange={(e) => onChange({ label: e.target.value })}
          placeholder={t('chart.patterns.dialog.labelPlaceholder')}
        />
      </Field>
      <HStack gap={3} align="flex-start">
        <Field label={t('chart.patterns.dialog.category')}>
          <Select
            value={form.category}
            onChange={(category) => onChange({ category: category as PatternDefinition['category'] })}
            options={CATEGORIES.map((category) => ({ value: category, label: t(`chart.patterns.categories.${category}`) }))}
          />
        </Field>
        <Field label={t('chart.patterns.dialog.sentiment')}>
          <Select
            value={form.sentiment}
            onChange={(sentiment) => onChange({ sentiment: sentiment as PatternSentiment })}
            options={SENTIMENTS.map((sentiment) => ({ value: sentiment, label: t(`chart.patterns.sentiments.${sentiment}`) }))}
          />
        </Field>
        <Field label={t('chart.patterns.dialog.bars')}>
          <Select
            value={String(form.bars)}
            onChange={(bars) => onChange({ bars: Number(bars) as PatternDefinition['bars'] })}
            options={BAR_COUNTS.map((count) => ({ value: String(count), label: t('chart.patterns.barCount', { count }) }))}
          />
        </Field>
      </HStack>
      <Field label={t('chart.patterns.dialog.description')}>
        <Textarea
          value={form.description}
          onChange={(e) => onChange({ description: e.target.value })}
          rows={2}
          placeholder={t('chart.patterns.dialog.descriptionPlaceholder')}
        />
      </Field>
    </Stack>
  );
};
