import type { Kline } from '@marketmind/types';
import { PatternConfigDialog } from '@renderer/components/Patterns/PatternConfigDialog';
import { useUserPatterns, type UserPattern } from '@renderer/hooks/useUserPatterns';
import type { ReactElement } from 'react';
import { useState } from 'react';
import { PatternInfoPopover } from '../PatternInfoPopover';
import type { SelectedPattern } from './usePatternLayer';

interface PatternDialogsProps {
  readonly selected: SelectedPattern | null;
  readonly onClose: () => void;
  readonly klines: Kline[];
}

export const PatternDialogs = ({ selected, onClose, klines }: PatternDialogsProps): ReactElement => {
  const { patterns, update } = useUserPatterns();
  const [editTarget, setEditTarget] = useState<UserPattern | null>(null);
  const userPattern = selected ? patterns.find(({ patternId }) => patternId === selected.hit.patternId) : undefined;

  const editUserPattern = (): void => {
    setEditTarget(userPattern ?? null);
    onClose();
  };

  return (
    <>
      {selected ? (
        <PatternInfoPopover
          {...selected}
          category={userPattern?.definition.category}
          description={userPattern?.definition.description}
          onEdit={userPattern && editUserPattern}
          onClose={onClose}
        />
      ) : null}
      <PatternConfigDialog
        isOpen={editTarget !== null}
        onClose={() => setEditTarget(null)}
        mode="edit"
        {...(editTarget ? { pattern: editTarget } : {})}
        isLoading={update.isPending}
        previewKlines={klines}
        onSubmit={(definition) => {
          if (!editTarget) return;
          void update.mutateAsync({ id: editTarget.id, definition }).then(() => setEditTarget(null));
        }}
      />
    </>
  );
};
