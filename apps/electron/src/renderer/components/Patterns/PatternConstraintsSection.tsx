import { Box, HStack, Stack, Text } from '@chakra-ui/react';
import type { Kline } from '@marketmind/types';
import { Textarea } from '@renderer/components/ui';
import { useMemo, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { PatternRowsSection, RemoveRowButton } from './PatternRowsSection';
import { constraintProblem, previewPattern, type PatternFormSectionProps } from './patternForm';

interface PatternConstraintsSectionProps extends PatternFormSectionProps {
  previewKlines: readonly Kline[] | undefined;
}

interface ConstraintRowProps {
  constraint: string;
  onChange: (constraint: string) => void;
  onRemove: () => void;
}

const ConstraintRow = ({ constraint, onChange, onRemove }: ConstraintRowProps): ReactElement => {
  const { t } = useTranslation();
  const problem = constraintProblem(constraint);

  return (
    <Stack gap={1}>
      <HStack gap={2} align="flex-start">
        <Box flex={1}>
          <Textarea
            value={constraint}
            onChange={(e) => onChange(e.target.value)}
            rows={1}
            fontFamily="mono"
            fontSize="xs"
            resize="vertical"
            placeholder="lowerWick(b0) >= params.wickRatio * body(b0)"
          />
        </Box>
        <Box pt={1}>
          <RemoveRowButton label={t('chart.patterns.dialog.removeConstraint')} onRemove={onRemove} />
        </Box>
      </HStack>
      {problem && (
        <Text fontSize="2xs" color="trading.loss" pl={2}>
          {'detail' in problem ? problem.detail : t(problem.textKey)}
        </Text>
      )}
    </Stack>
  );
};

export const PatternConstraintsSection = ({ form, onChange, previewKlines }: PatternConstraintsSectionProps): ReactElement => {
  const { t } = useTranslation();
  const { constraints } = form;
  const preview = useMemo(() => previewPattern(form, previewKlines), [form, previewKlines]);

  return (
    <PatternRowsSection
      title={t('chart.patterns.dialog.constraints')}
      addLabel={t('chart.patterns.dialog.addConstraint')}
      onAdd={() => onChange({ constraints: [...constraints, ''] })}
    >
      <Text fontSize="xs" color="fg.muted">
        {t('chart.patterns.dialog.constraintsHint')}
      </Text>
      {preview && (
        <Box bg="bg.muted" borderRadius="sm" px={2} py={1}>
          <Text fontSize="2xs" color="fg.muted">
            {preview.matchCount === null
              ? t('chart.patterns.dialog.previewInvalid')
              : t('chart.patterns.dialog.previewMatches', { n: preview.barCount, count: preview.matchCount })}
          </Text>
        </Box>
      )}
      {constraints.map((constraint, index) => (
        <ConstraintRow
          key={index}
          constraint={constraint}
          onChange={(changed) => onChange({ constraints: constraints.with(index, changed) })}
          onRemove={() => onChange({ constraints: constraints.toSpliced(index, 1) })}
        />
      ))}
    </PatternRowsSection>
  );
};
