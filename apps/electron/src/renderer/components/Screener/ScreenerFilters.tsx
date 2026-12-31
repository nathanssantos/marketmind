import type { SavedScreener, ScreenerFilterCondition } from '@marketmind/types';
import type { ReactElement } from 'react';
import type { Screener } from '../../hooks/useScreener';
import { useScreenerStore } from '../../store/screenerStore';
import { FilterBuilder } from './FilterBuilder';
import { FilterChip } from './FilterChip';
import { PresetBar } from './PresetBar';
import { SavedScreenersList } from './SavedScreenersList';

type ScreenerFiltersProps = Pick<Screener, 'presets' | 'indicators' | 'savedScreeners' | 'deleteScreener' | 'isDeleting'>;

export const ScreenerFilters = ({ presets, indicators, savedScreeners, deleteScreener, isDeleting }: ScreenerFiltersProps): ReactElement => {
  const activePresetId = useScreenerStore((s) => s.activePresetId);
  const customFilters = useScreenerStore((s) => s.customFilters);
  const { setActivePresetId, addFilter, updateFilter, removeFilter, clearFilters, setFilters } = useScreenerStore.getState();

  const selectPreset = (id: string | null): void => {
    setActivePresetId(id);
    if (id !== null) setFilters([]);
  };

  const loadFilters = (filters: ScreenerFilterCondition[]): void => {
    setFilters(filters);
    setActivePresetId(null);
  };

  return (
    <>
      <PresetBar presets={presets} activePresetId={activePresetId} onSelectPreset={selectPreset} />

      {activePresetId === null && (
        <>
          <FilterBuilder
            filters={customFilters}
            indicators={indicators}
            onAdd={addFilter}
            onUpdate={updateFilter}
            onRemove={removeFilter}
          />
          <FilterChip filters={customFilters} onRemove={removeFilter} onClearAll={clearFilters} />
        </>
      )}

      <SavedScreenersList
        savedScreeners={savedScreeners as SavedScreener[]}
        onLoad={loadFilters}
        onDelete={(id) => { void deleteScreener(id); }}
        isDeleting={isDeleting}
      />
    </>
  );
};
