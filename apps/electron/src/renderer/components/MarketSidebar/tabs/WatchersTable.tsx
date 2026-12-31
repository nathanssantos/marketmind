import type { MarketType } from '@marketmind/types';
import { Badge, Select } from '@renderer/components/ui';
import { MarketTypeBadge } from '@renderer/components/Trading/TradeBadges';
import { RowSymbol, type NavigateToSymbol } from '@renderer/components/Trading/TradeSymbol';
import { directionAfterClick } from '@renderer/components/Trading/tradingTableSort';
import { TradingTable, TradingTableCell, TradingTableRow, type TradingTableColumn } from '@renderer/components/Trading/TradingTable';
import { useTradingProfiles } from '@renderer/hooks/useTradingProfiles';
import { useUIStore } from '@renderer/store/uiStore';
import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { sortWatchers } from './watchersTabUtils';

interface ActiveWatcher {
  watcherId: string;
  symbol: string;
  interval: string;
  marketType: MarketType;
  profileId?: string;
  profileName?: string;
}

interface WatchersTableProps {
  watchers: ActiveWatcher[];
  onNavigateToSymbol?: NavigateToSymbol;
}

export const WatchersTable = memo(({ watchers, onNavigateToSymbol }: WatchersTableProps) => {
  const { t } = useTranslation();
  const { profiles, assignToWatcher } = useTradingProfiles();

  const profileOptions = useMemo(() => [
    { value: '', label: t('tradingProfiles.watchers.usingDefault') },
    ...profiles.map((p) => ({ value: p.id, label: p.name })),
  ], [profiles, t]);

  const { sortKey, sortDirection, setWatchersTableSort } = useUIStore(
    useShallow((s) => ({
      sortKey: s.watchersTableSortKey,
      sortDirection: s.watchersTableSortDirection,
      setWatchersTableSort: s.setWatchersTableSort,
    }))
  );

  const handleSort = (key: string): void =>
    setWatchersTableSort(key, directionAfterClick(key, { key: sortKey, direction: sortDirection }, 'asc'));

  const sortedWatchers = useMemo(
    () => sortWatchers(watchers, sortKey, sortDirection),
    [watchers, sortKey, sortDirection],
  );

  const columns: TradingTableColumn[] = [
    { key: 'symbol', header: t('trading.orders.symbol'), sticky: true, minW: '100px' },
    { key: 'interval', header: t('tradingProfiles.watchers.interval'), minW: '80px' },
    { key: 'type', header: t('trading.orders.type'), minW: '90px' },
    { key: 'profile', header: t('tradingProfiles.watchers.profile'), minW: '150px' },
  ];

  return (
    <TradingTable
      columns={columns}
      minW="450px"
      sortKey={sortKey}
      sortDirection={sortDirection}
      onSort={handleSort}
    >
      {sortedWatchers.map((watcher) => (
        <TradingTableRow key={watcher.watcherId}>
          <TradingTableCell sticky>
            <RowSymbol symbol={watcher.symbol} marketType={watcher.marketType} onNavigateToSymbol={onNavigateToSymbol} />
          </TradingTableCell>
          <TradingTableCell>
            <Badge colorPalette="blue" size="xs">
              {watcher.interval}
            </Badge>
          </TradingTableCell>
          <TradingTableCell>
            <MarketTypeBadge marketType={watcher.marketType} />
          </TradingTableCell>
          <TradingTableCell>
            <Select
              value={watcher.profileId ?? ''}
              options={profileOptions}
              onChange={(v) => void assignToWatcher(watcher.watcherId, v || null)}
              size="xs"
            />
          </TradingTableCell>
        </TradingTableRow>
      ))}
    </TradingTable>
  );
});

WatchersTable.displayName = 'WatchersTable';
