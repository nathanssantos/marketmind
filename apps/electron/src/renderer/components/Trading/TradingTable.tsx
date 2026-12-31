import { Table } from '@renderer/components/ui';
import { Box, Flex } from '@chakra-ui/react';
import type { ReactElement, ReactNode } from 'react';
import { LuArrowDown, LuArrowUp, LuArrowUpDown } from 'react-icons/lu';
import type { SortDirection } from './tradingTableSort';

type CellAlign = 'left' | 'center' | 'right';

export interface TradingTableColumn {
  key: string;
  header: string;
  sticky?: boolean;
  textAlign?: CellAlign;
  minW?: string;
  sortable?: boolean;
}

interface TradingTableProps {
  columns: TradingTableColumn[];
  children: ReactNode;
  minW?: string;
  sortKey?: string | null;
  sortDirection?: SortDirection | null;
  onSort?: (key: string) => void;
}

const STICKY_STYLES = {
  position: 'sticky' as const,
  left: 0,
  zIndex: 1,
  bg: 'bg.panel',
  borderRight: '1px solid',
  borderColor: 'border.muted',
};

const JUSTIFY_OF: Record<CellAlign, string> = { left: 'flex-start', center: 'center', right: 'flex-end' };
const IDLE_SORT_ICON_OPACITY = 0.3;

const SortIcon = ({ direction }: { direction: SortDirection | null }): ReactElement => {
  if (direction === 'asc') return <LuArrowUp size={12} />;
  return direction === 'desc' ? <LuArrowDown size={12} /> : <LuArrowUpDown size={12} />;
};

interface HeaderCellProps {
  column: TradingTableColumn;
  isSorted: boolean;
  sortDirection: SortDirection | null;
  onSort?: (key: string) => void;
}

const HeaderCell = ({ column, isSorted, sortDirection, onSort }: HeaderCellProps): ReactElement => {
  const { key, header, sticky, minW, textAlign = 'left' } = column;
  const sort = column.sortable === false ? undefined : onSort;

  return (
    <Table.ColumnHeader
      {...(sticky ? STICKY_STYLES : {})}
      minW={minW}
      textAlign={column.textAlign}
      px={1.5}
      py={1}
      whiteSpace="nowrap"
      fontSize="2xs"
      fontWeight="semibold"
      textTransform="uppercase"
      letterSpacing="wider"
      color={isSorted ? 'fg' : 'fg.muted'}
      cursor={sort ? 'pointer' : 'default'}
      userSelect="none"
      _hover={sort ? { color: 'fg', bg: 'bg.muted' } : undefined}
      onClick={sort ? () => sort(key) : undefined}
    >
      <Flex align="center" gap={1} w="100%" justify={sort ? 'space-between' : JUSTIFY_OF[textAlign]}>
        <Box flex={textAlign === 'right' ? 1 : undefined} textAlign={column.textAlign}>
          {header}
        </Box>
        {sort && (
          <Box opacity={isSorted ? 1 : IDLE_SORT_ICON_OPACITY} fontSize="xs" flexShrink={0}>
            <SortIcon direction={isSorted ? sortDirection : null} />
          </Box>
        )}
      </Flex>
    </Table.ColumnHeader>
  );
};

export const TradingTable = ({ columns, children, minW = '1200px', sortKey, sortDirection = null, onSort }: TradingTableProps): ReactElement => (
  <Box overflowX="auto" maxW="100%">
    <Table.Root size="sm" minW={minW}>
      <Table.Header>
        <Table.Row>
          {columns.map((column) => (
            <HeaderCell
              key={column.key}
              column={column}
              isSorted={sortKey === column.key}
              sortDirection={sortDirection}
              onSort={onSort}
            />
          ))}
        </Table.Row>
      </Table.Header>
      <Table.Body>{children}</Table.Body>
    </Table.Root>
  </Box>
);

interface TradingTableRowProps {
  children: ReactNode;
  onClick?: () => void;
}

export const TradingTableRow = ({ children, onClick }: TradingTableRowProps): ReactElement => (
  <Table.Row
    _hover={{ bg: 'bg.muted' }}
    cursor={onClick ? 'pointer' : 'default'}
    onClick={onClick}
  >
    {children}
  </Table.Row>
);

interface TradingTableCellProps {
  children: ReactNode;
  sticky?: boolean;
  textAlign?: CellAlign;
}

export const TradingTableCell = ({ children, sticky, textAlign }: TradingTableCellProps): ReactElement => (
  <Table.Cell
    {...(sticky ? STICKY_STYLES : {})}
    textAlign={textAlign}
    px={1.5}
    py={1}
    whiteSpace="nowrap"
    fontSize="2xs"
  >
    {children}
  </Table.Cell>
);
