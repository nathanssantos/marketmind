import type { MarketType, ScreenerSortField } from '@marketmind/types';
import { HStack, Stack, Text } from '@chakra-ui/react';
import { MM } from '@marketmind/tokens';
import { BetaBadge, Callout, DialogShell, LoadingSpinner } from '@renderer/components/ui';
import { useDisclosure } from '@renderer/hooks';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { useScreener } from '../../hooks/useScreener';
import { useScreenerStore } from '../../store/screenerStore';
import { SaveScreenerDialog } from './SaveScreenerDialog';
import { ScreenerFilters } from './ScreenerFilters';
import { ScreenerFooter } from './ScreenerFooter';
import { ScreenerMarketControls } from './ScreenerMarketControls';
import { ScreenerResultsTable } from './ScreenerResultsTable';

export const ScreenerDialog = memo(({ onSymbolClick }: { onSymbolClick?: (symbol: string, marketType?: MarketType) => void }) => {
  const { t } = useTranslation();
  const saveDialog = useDisclosure();
  const { results, isLoading, isFetching, error, refetch, saveScreener, isSaving, ...filterSources } = useScreener();
  const { isScreenerOpen, setScreenerOpen, hasFilters, sortBy, sortDirection, toggleSort, marketType } = useScreenerStore(
    useShallow((s) => ({
      isScreenerOpen: s.isScreenerOpen,
      setScreenerOpen: s.setScreenerOpen,
      hasFilters: s.customFilters.length > 0 || s.activePresetId !== null,
      sortBy: s.sortBy,
      sortDirection: s.sortDirection,
      toggleSort: s.toggleSort,
      marketType: s.marketType,
    })),
  );

  return (
    <>
      <DialogShell
        isOpen={isScreenerOpen}
        onClose={() => setScreenerOpen(false)}
        size="xl"
        title={
          <HStack gap={2} as="span">
            <Text as="span">{t('screener.title')}</Text>
            <BetaBadge />
          </HStack>
        }
        description={t('screener.dialogDescription')}
        headerAction={<ScreenerMarketControls />}
        footer={
          <ScreenerFooter
            results={results}
            onRefresh={refetch}
            isRefreshing={isFetching}
            onSave={saveDialog.open}
            canSave={hasFilters}
          />
        }
      >
        <Stack gap={MM.spacing.row.gap}>
          <ScreenerFilters {...filterSources} />

          {error && (
            <Callout tone="danger" compact>
              {t('screener.error')}
            </Callout>
          )}

          {isLoading && <LoadingSpinner />}
          {!isLoading && results && (
            <ScreenerResultsTable
              results={results.results}
              sortKey={sortBy}
              sortDirection={sortDirection}
              onSort={(key) => toggleSort(key as ScreenerSortField)}
              onSymbolClick={onSymbolClick ? (symbol) => onSymbolClick(symbol, marketType) : undefined}
            />
          )}
        </Stack>
      </DialogShell>

      <SaveScreenerDialog
        isOpen={saveDialog.isOpen}
        onClose={saveDialog.close}
        onSave={async (name) => { await saveScreener(name); }}
        isLoading={isSaving}
      />
    </>
  );
});

ScreenerDialog.displayName = 'ScreenerDialog';
