import type { UserIndicator } from '@marketmind/trading-core';
import { ConfirmationDialog } from '@renderer/components/ui';
import { useUserIndicators } from '@renderer/hooks';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { IndicatorConfigDialog, type IndicatorConfigResult } from './IndicatorConfigDialog';

export type UserIndicatorDialog =
  | { kind: 'create' }
  | { kind: 'edit'; indicator: UserIndicator }
  | { kind: 'delete'; indicator: UserIndicator };

interface UserIndicatorDialogsProps {
  dialog: UserIndicatorDialog | null;
  onClose: () => void;
}

export const UserIndicatorDialogs = ({ dialog, onClose }: UserIndicatorDialogsProps): ReactElement => {
  const { t } = useTranslation();
  const { create, update, remove } = useUserIndicators();
  const edited = dialog?.kind === 'edit' ? dialog.indicator : undefined;
  const deleted = dialog?.kind === 'delete' ? dialog.indicator : undefined;

  const save = async (result: IndicatorConfigResult): Promise<void> => {
    if (result.mode === 'create') {
      const { catalogType, label, params } = result;
      await create.mutateAsync({ catalogType, label, params });
    } else if (result.mode === 'edit') {
      const { id, label, params } = result;
      await update.mutateAsync({ id, label, params });
    }
    onClose();
  };

  const confirmDelete = async (): Promise<void> => {
    if (!deleted) return;
    await remove.mutateAsync({ id: deleted.id });
    onClose();
  };

  return (
    <>
      <IndicatorConfigDialog
        isOpen={dialog?.kind === 'create' || edited !== undefined}
        onClose={onClose}
        mode={edited ? 'edit' : 'create'}
        instance={edited}
        isLoading={create.isPending || update.isPending}
        onSubmit={(result) => { void save(result); }}
      />

      <ConfirmationDialog
        isOpen={deleted !== undefined}
        onClose={onClose}
        onConfirm={() => { void confirmDelete(); }}
        title={t('settings.indicators.deleteTitle')}
        description={t('settings.indicators.deleteDescription', { label: deleted?.label ?? '' })}
        isDestructive
        isLoading={remove.isPending}
      />
    </>
  );
};
