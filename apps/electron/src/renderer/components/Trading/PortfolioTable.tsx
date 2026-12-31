import { Flex, Text } from '@chakra-ui/react';
import { useUIStore } from '@renderer/store/uiStore';
import { memo, useMemo, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { formatDate, formatPrice } from './orderHelpers';
import { AutoTradeIcon, EntriesBadge, LeverageBadge, MarketTypeBadge, SetupBadge, SideBadge } from './TradeBadges';
import { RowSymbol, type NavigateToSymbol } from './TradeSymbol';
import { TradingTable, TradingTableCell, TradingTableRow, type TradingTableColumn } from './TradingTable';
import { directionAfterClick, sortRows, type RowComparators } from './tradingTableSort';
import { autoTradeOfPosition, exposureOf, formatPositionPnl, formatPositionQuantity } from './positionFormat';
import type { PortfolioPosition } from './portfolioTypes';

interface PortfolioTableProps {
  positions: PortfolioPosition[];
  currency: string;
  walletBalance: number;
  onNavigateToSymbol?: NavigateToSymbol;
}

const COMPARATORS: RowComparators<PortfolioPosition> = {
  symbol: (a, b) => a.symbol.localeCompare(b.symbol),
  pnl: (a, b) => a.pnl - b.pnl,
  side: (a, b) => a.side.localeCompare(b.side),
  type: (a, b) => (a.marketType ?? '').localeCompare(b.marketType ?? ''),
  setup: (a, b) => (a.setupType ?? '').localeCompare(b.setupType ?? ''),
  opened: (a, b) => a.openedAt.getTime() - b.openedAt.getTime(),
  quantity: (a, b) => a.quantity - b.quantity,
  avgPrice: (a, b) => a.avgPrice - b.avgPrice,
  currentPrice: (a, b) => a.currentPrice - b.currentPrice,
  stopLoss: (a, b) => (a.stopLoss ?? 0) - (b.stopLoss ?? 0),
  takeProfit: (a, b) => (a.takeProfit ?? 0) - (b.takeProfit ?? 0),
  exposure: (a, b) => exposureOf(a) - exposureOf(b),
};

const PnlCell = ({ position }: { position: PortfolioPosition }): ReactElement =>
  Number.isFinite(position.pnl) && Number.isFinite(position.pnlPercent) ? (
    <Text fontWeight="medium" color={position.pnl >= 0 ? 'trading.profit' : 'trading.loss'}>
      {formatPositionPnl(position)}
    </Text>
  ) : (
    <Text color="fg.muted">-</Text>
  );

interface PositionRowProps {
  position: PortfolioPosition;
  currency: string;
  walletBalance: number;
  onNavigateToSymbol?: NavigateToSymbol;
}

const PositionRow = ({ position, currency, walletBalance, onNavigateToSymbol }: PositionRowProps): ReactElement => {
  const isLong = position.side === 'LONG';

  return (
    <TradingTableRow>
      <TradingTableCell sticky>
        <RowSymbol
          symbol={position.symbol}
          marketType={position.marketType}
          side={isLong ? 'long' : 'short'}
          onNavigateToSymbol={onNavigateToSymbol}
        />
      </TradingTableCell>
      <TradingTableCell textAlign="right"><PnlCell position={position} /></TradingTableCell>
      <TradingTableCell textAlign="right">
        <Flex align="center" gap={1} justify="flex-end">
          <Text color="fg.muted">
            {walletBalance > 0 ? ((exposureOf(position) / walletBalance) * 100).toFixed(1) : '0.0'}%
          </Text>
          <LeverageBadge leverage={position.leverage} />
        </Flex>
      </TradingTableCell>
      <TradingTableCell>
        <Flex align="center" gap={1}>
          <SideBadge isLong={isLong} />
          <EntriesBadge count={position.count} />
        </Flex>
      </TradingTableCell>
      <TradingTableCell>
        {position.setupType ? <SetupBadge label={position.setupType} autoTrade={autoTradeOfPosition(position)} /> : '-'}
      </TradingTableCell>
      <TradingTableCell><MarketTypeBadge marketType={position.marketType} /></TradingTableCell>
      <TradingTableCell>
        <Text color="fg.muted">{formatDate(position.openedAt)}</Text>
      </TradingTableCell>
      <TradingTableCell textAlign="right">{formatPositionQuantity(position.quantity)}</TradingTableCell>
      <TradingTableCell textAlign="right">{formatPrice(position.avgPrice, currency)}</TradingTableCell>
      <TradingTableCell textAlign="right">
        <Text fontWeight="medium">{formatPrice(position.currentPrice, currency)}</Text>
      </TradingTableCell>
      <TradingTableCell textAlign="right">
        <Text color="trading.loss">{formatPrice(position.stopLoss, currency)}</Text>
      </TradingTableCell>
      <TradingTableCell textAlign="right">
        <Text color="trading.profit">{formatPrice(position.takeProfit, currency)}</Text>
      </TradingTableCell>
      <TradingTableCell>{position.isAutoTrade && <AutoTradeIcon />}</TradingTableCell>
    </TradingTableRow>
  );
};

export const PortfolioTable = memo(({ positions, currency, walletBalance, onNavigateToSymbol }: PortfolioTableProps) => {
  const { t } = useTranslation();
  const { sortKey, sortDirection, setPortfolioTableSort } = useUIStore(useShallow((s) => ({
    sortKey: s.portfolioTableSortKey,
    sortDirection: s.portfolioTableSortDirection,
    setPortfolioTableSort: s.setPortfolioTableSort,
  })));

  const handleSort = (key: string): void =>
    setPortfolioTableSort(key, directionAfterClick(key, { key: sortKey, direction: sortDirection }));

  const sortedPositions = useMemo(
    () => sortRows(positions, COMPARATORS, { key: sortKey, direction: sortDirection }),
    [positions, sortKey, sortDirection],
  );

  const columns: TradingTableColumn[] = [
    { key: 'symbol', header: t('trading.orders.symbol'), sticky: true },
    { key: 'pnl', header: t('trading.portfolio.pnl'), textAlign: 'right' },
    { key: 'exposure', header: t('trading.portfolio.exposure'), textAlign: 'right' },
    { key: 'side', header: t('trading.orders.side') },
    { key: 'setup', header: t('trading.orders.setup') },
    { key: 'type', header: t('trading.orders.type') },
    { key: 'opened', header: t('trading.portfolio.opened') },
    { key: 'quantity', header: t('trading.portfolio.quantity'), textAlign: 'right' },
    { key: 'avgPrice', header: t('trading.portfolio.avgPrice'), textAlign: 'right' },
    { key: 'currentPrice', header: t('trading.portfolio.currentPrice'), textAlign: 'right' },
    { key: 'stopLoss', header: t('trading.orders.stopLoss'), textAlign: 'right' },
    { key: 'takeProfit', header: t('trading.orders.takeProfit'), textAlign: 'right' },
    { key: 'auto', header: '', sortable: false },
  ];

  return (
    <TradingTable columns={columns} minW="1100px" sortKey={sortKey} sortDirection={sortDirection} onSort={handleSort}>
      {sortedPositions.map((position) => (
        <PositionRow
          key={position.id}
          position={position}
          currency={currency}
          walletBalance={walletBalance}
          onNavigateToSymbol={onNavigateToSymbol}
        />
      ))}
    </TradingTable>
  );
});

PortfolioTable.displayName = 'PortfolioTable';
