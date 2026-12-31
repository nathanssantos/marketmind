import { Flex, Stack } from '@chakra-ui/react';
import type { UserIndicator } from '@marketmind/trading-core';
import type { ConfluenceConditionDto } from '@marketmind/types';
import { Button, EmptyState } from '@renderer/components/ui';
import { createUniqueId } from '@renderer/utils/uniqueId';
import { useMemo, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuPlus } from 'react-icons/lu';
import { IndicatorConfigDialog, type IndicatorConfigResult } from '../Indicators/IndicatorConfigDialog';
import { ConfluenceConditionCard } from './ConfluenceConditionCard';
import { inOrder, renumbered, swapped, type ConfluenceConditionFields } from './confluenceConditions';

export interface ConfluenceEditorProps {
  conditions: ConfluenceConditionDto[];
  availableIndicators: UserIndicator[];
  onChange: (next: ConfluenceConditionDto[]) => void;
  isSaving?: boolean;
}

type ConditionDialog = { kind: 'create' } | { kind: 'edit'; condition: ConfluenceConditionDto };

export const ConfluenceEditor = ({ conditions, availableIndicators, onChange, isSaving }: ConfluenceEditorProps): ReactElement => {
  const { t } = useTranslation();
  const [dialog, setDialog] = useState<ConditionDialog | null>(null);
  const sorted = useMemo(() => inOrder(conditions), [conditions]);

  const commit = (next: ConfluenceConditionDto[]): void => onChange(renumbered(next));

  const change = (id: string, patch: Partial<ConfluenceConditionDto>): void =>
    commit(sorted.map((condition) => (condition.id === id ? { ...condition, ...patch } : condition)));

  const add = (fields: ConfluenceConditionFields): void =>
    commit([...sorted, { ...fields, id: createUniqueId(), enabled: true, order: sorted.length }]);

  const save = (result: IndicatorConfigResult): void => {
    if (result.mode !== 'confluence-condition') return;
    const { mode: _mode, ...fields } = result;
    if (dialog?.kind === 'edit') change(dialog.condition.id, fields);
    else add(fields);
    setDialog(null);
  };

  return (
    <Stack gap={2}>
      <Flex justify="flex-end" align="center">
        <Button
          size="2xs"
          variant="outline"
          onClick={() => setDialog({ kind: 'create' })}
          disabled={availableIndicators.length === 0}
        >
          <LuPlus />
          {t('confluence.editor.add')}
        </Button>
      </Flex>

      {sorted.length === 0 ? (
        <EmptyState
          title={t('confluence.editor.emptyTitle')}
          description={t('confluence.editor.emptyDescription')}
        />
      ) : (
        <Stack gap={2}>
          {sorted.map((condition, index) => (
            <ConfluenceConditionCard
              key={condition.id}
              condition={condition}
              indicator={availableIndicators.find(({ id }) => id === condition.userIndicatorId)}
              isFirst={index === 0}
              isLast={index === sorted.length - 1}
              isSaving={isSaving}
              onToggle={(enabled) => change(condition.id, { enabled })}
              onMove={(direction) => commit(swapped(sorted, index, index + direction))}
              onEdit={() => setDialog({ kind: 'edit', condition })}
              onDelete={() => commit(sorted.toSpliced(index, 1))}
            />
          ))}
        </Stack>
      )}

      {dialog && (
        <IndicatorConfigDialog
          isOpen
          onClose={() => setDialog(null)}
          mode="confluence-condition"
          availableIndicators={availableIndicators}
          initialCondition={dialog.kind === 'edit' ? dialog.condition : undefined}
          onSubmit={save}
        />
      )}
    </Stack>
  );
};
