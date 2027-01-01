import type { PositionSide } from '@marketmind/types';

interface PositionRow {
  symbol: string;
  side: PositionSide;
  status: string | null;
}

interface EntryOnSymbol {
  symbol: string;
  side: PositionSide;
}

export const openPositionsReducedBy = <Row extends PositionRow>(rows: Row[] | undefined, entry: EntryOnSymbol): Row[] =>
  (rows ?? []).filter(({ symbol, side, status }) => symbol === entry.symbol && side !== entry.side && status === 'open');
