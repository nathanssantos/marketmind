import type { MarketType, PositionSide } from '@marketmind/types';

export interface ClosingWallet {
  walletType?: string | null;
  exchange?: string | null;
}

export interface ClosableEntry {
  id: string;
  symbol: string;
  side: PositionSide;
  status: string | null;
  quantity: string;
  marketType?: MarketType | null;
}

const QUANTITY_DECIMALS = 8;
const EXCHANGE_WITHOUT_FUTURES = 'INTERACTIVE_BROKERS';

export const isPaperWallet = (wallet: ClosingWallet | null | undefined): boolean =>
  (wallet?.walletType ?? 'paper') === 'paper';

const holdsFuturesOnExchange = (wallet: ClosingWallet | null | undefined): boolean =>
  !!wallet && !isPaperWallet(wallet) && wallet.exchange !== EXCHANGE_WITHOUT_FUTURES;

export const entriesClosedTogether = <Entry extends ClosableEntry>(
  entries: Entry[],
  entryId: string | null,
  wallet: ClosingWallet | null | undefined,
): Entry[] => {
  const target = entries.find((entry) => entry.id === entryId);
  if (!target) return [];
  if (target.marketType !== 'FUTURES' || !holdsFuturesOnExchange(wallet)) return [target];
  return entries.filter((entry) =>
    entry.status === 'open'
    && entry.marketType === 'FUTURES'
    && entry.symbol === target.symbol
    && entry.side === target.side,
  );
};

export const totalQuantityOf = (entries: ClosableEntry[]): string => {
  const [first, ...others] = entries;
  if (first && others.length === 0) return first.quantity;
  return String(parseFloat(entries.reduce((sum, { quantity }) => sum + parseFloat(quantity), 0).toFixed(QUANTITY_DECIMALS)));
};
