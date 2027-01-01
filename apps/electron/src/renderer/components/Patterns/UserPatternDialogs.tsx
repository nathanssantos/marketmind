import type { PatternDefinition } from '@marketmind/trading-core';
import { ConfirmationDialog } from '@renderer/components/ui';
import { useUserPatterns, type UserPattern } from '@renderer/hooks/useUserPatterns';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { PatternConfigDialog } from './PatternConfigDialog';

export type UserPatternDialog =
  | { kind: 'create' }
  | { kind: 'edit'; pattern: UserPattern }
  | { kind: 'delete'; pattern: UserPattern };

interface UserPatternDialogsProps {
  dialog: UserPatternDialog | null;
  onClose: () => void;
}

export const UserPatternDialogs = ({ dialog, onClose }: UserPatternDialogsProps): ReactElement => {
  const { t } = useTranslation();
  const { create, update, remove } = useUserPatterns();
  const edited = dialog?.kind === 'edit' ? dialog.pattern : undefined;
  const deleted = dialog?.kind === 'delete' ? dialog.pattern : undefined;

  const save = async (definition: PatternDefinition): Promise<void> => {
    if (edited) await update.mutateAsync({ id: edited.id, definition });
    else await create.mutateAsync({ definition });
    onClose();
  };

  const confirmDelete = async (): Promise<void> => {
    if (!deleted) return;
    await remove.mutateAsync({ id: deleted.id });
    onClose();
  };

  return (
    <>
      <PatternConfigDialog
        isOpen={dialog?.kind === 'create' || edited !== undefined}
        onClose={onClose}
        mode={edited ? 'edit' : 'create'}
        pattern={edited}
        isLoading={create.isPending || update.isPending}
        onSubmit={(definition) => { void save(definition); }}
      />

      <ConfirmationDialog
        isOpen={deleted !== undefined}
        onClose={onClose}
        onConfirm={() => { void confirmDelete(); }}
        title={t('chart.patterns.deleteTitle')}
        description={t('chart.patterns.deleteDescription', { label: deleted?.label ?? '' })}
        isDestructive
        isLoading={remove.isPending}
      />
    </>
  );
};
