import type { MarketType, PositionSide } from '@marketmind/types';
import { isEntryFeeInQuoteAsset } from './entryFeeInQuoteAsset';
import type { PortfolioPosition } from './portfolioTypes';

type StoredNumber = string | number | null;

export interface OpenExecutionInput {
  id: string;
  symbol: string;
  side: PositionSide;
  quantity: string | number;
  entryPrice: string | number;
  stopLoss?: StoredNumber;
  takeProfit?: StoredNumber;
  setupType?: string | null;
  openedAt: string | Date;
  status: string | null;
  marketType?: MarketType | null;
  leverage?: number | null;
  entryFee?: StoredNumber;
  commissionAsset?: string | null;
  accumulatedFunding?: StoredNumber;
}

const numberOf = (stored: StoredNumber | undefined): number => {
  if (stored === null || stored === undefined || stored === '') return 0;
  const parsed = typeof stored === 'string' ? parseFloat(stored) : stored;
  return Number.isFinite(parsed) ? parsed : 0;
};

const optionalNumberOf = (stored: StoredNumber | undefined): number | undefined =>
  stored === null || stored === undefined ? undefined : numberOf(stored);

const notionalOf = ({ entryPrice, quantity }: OpenExecutionInput): number => numberOf(entryPrice) * numberOf(quantity);

const sumOf = <Item>(items: Item[], valueOf: (item: Item) => number): number =>
  items.reduce((sum, item) => sum + valueOf(item), 0);

const movedInFavour = ({ side, from, to }: { side: PositionSide; from: number; to: number }): number =>
  side === 'LONG' ? to - from : from - to;

const groupBySymbolAndSide = (executions: OpenExecutionInput[]): [OpenExecutionInput, ...OpenExecutionInput[]][] => {
  const groups = new Map<string, [OpenExecutionInput, ...OpenExecutionInput[]]>();
  for (const execution of executions) {
    const key = `${execution.symbol}-${execution.side}`;
    const group = groups.get(key);
    if (group) group.push(execution);
    else groups.set(key, [execution]);
  }
  return [...groups.values()];
};

const positionOf = (group: [OpenExecutionInput, ...OpenExecutionInput[]], livePrice: number | undefined): PortfolioPosition => {
  const [primary] = group;
  const { id, symbol, side } = primary;
  const quantity = sumOf(group, (entry) => numberOf(entry.quantity));
  const avgPrice = sumOf(group, notionalOf) / (quantity || 1);
  const currentPrice = livePrice ?? avgPrice;
  const move = movedInFavour({ side, from: avgPrice, to: currentPrice });
  const leverage = primary.leverage ?? 1;

  return {
    id,
    symbol,
    side,
    quantity,
    avgPrice,
    currentPrice,
    pnl: move * quantity,
    pnlPercent: avgPrice > 0 ? (move / avgPrice) * 100 * leverage : 0,
    stopLoss: optionalNumberOf(primary.stopLoss),
    takeProfit: optionalNumberOf(primary.takeProfit),
    setupType: primary.setupType ?? undefined,
    openedAt: new Date(primary.openedAt),
    status: 'open',
    marketType: primary.marketType ?? 'FUTURES',
    isAutoTrade: !!primary.setupType,
    count: group.length,
    leverage,
    entryFee: sumOf(group.filter(isEntryFeeInQuoteAsset), (entry) => numberOf(entry.entryFee)),
    notionalWithUnknownEntryFee: sumOf(group.filter((entry) => !isEntryFeeInQuoteAsset(entry)), notionalOf),
    accumulatedFunding: sumOf(group, (entry) => numberOf(entry.accumulatedFunding)),
  };
};

export const buildPortfolioPositions = (
  executions: OpenExecutionInput[],
  centralizedPrices: Record<string, number | undefined>,
  tickerPrices: Record<string, StoredNumber | undefined>,
): PortfolioPosition[] =>
  groupBySymbolAndSide(executions.filter(({ status }) => status === 'open')).map((group) => {
    const [{ symbol }] = group;
    return positionOf(group, centralizedPrices[symbol] ?? optionalNumberOf(tickerPrices[symbol]));
  });

const entryFeesOf = (pos: PortfolioPosition, takerRate: number): number => {
  const unknownNotional = pos.notionalWithUnknownEntryFee ?? 0;
  const knownNotional = pos.avgPrice * pos.quantity - unknownNotional;
  const knownFees = pos.entryFee > 0 ? pos.entryFee : knownNotional * takerRate;
  return knownFees + unknownNotional * takerRate;
};

const feesOfClosingAt = (pos: PortfolioPosition, exitPrice: number, takerRate: number): number =>
  entryFeesOf(pos, takerRate) + exitPrice * pos.quantity * takerRate;

const netResultOfClosingAt = (pos: PortfolioPosition, exitPrice: number, takerRate: number): number =>
  movedInFavour({ side: pos.side, from: pos.avgPrice, to: exitPrice }) * pos.quantity
  - feesOfClosingAt(pos, exitPrice, takerRate)
  + (pos.accumulatedFunding ?? 0);

const projectClosing = (
  positions: PortfolioPosition[],
  exitPriceOf: (pos: PortfolioPosition) => number | undefined,
  takerRate: number,
): { total: number; count: number } => {
  const results = positions.flatMap((pos) => {
    const exitPrice = exitPriceOf(pos);
    return exitPrice ? [netResultOfClosingAt(pos, exitPrice, takerRate)] : [];
  });
  return { total: sumOf(results, (result) => result), count: results.length };
};

export interface StopProtectedPnl {
  total: number;
  positionsWithStops: number;
}

export interface TpProjectedProfit {
  total: number;
  positionsWithTp: number;
}

export const computeStopProtectedPnl = (positions: PortfolioPosition[], takerRate: number): StopProtectedPnl => {
  const { total, count } = projectClosing(positions, ({ stopLoss }) => stopLoss, takerRate);
  return { total, positionsWithStops: count };
};

export const computeTpProjectedProfit = (positions: PortfolioPosition[], takerRate: number): TpProjectedProfit => {
  const { total, count } = projectClosing(positions, ({ takeProfit }) => takeProfit, takerRate);
  return { total, positionsWithTp: count };
};

export const computeTotalExposure = (positions: PortfolioPosition[]): number =>
  sumOf(positions, (pos) => pos.avgPrice * pos.quantity);

export const computeTotalMargin = (positions: PortfolioPosition[]): number =>
  sumOf(positions, (pos) => (pos.avgPrice * pos.quantity) / (pos.leverage || 1));

export const computeTotalPnl = (positions: PortfolioPosition[]): number => sumOf(positions, ({ pnl }) => pnl);

export const hasLeveragedPosition = (positions: PortfolioPosition[]): boolean =>
  positions.some((pos) => pos.leverage > 1);

export const computeTotalFees = (positions: PortfolioPosition[], takerRate: number): number =>
  sumOf(positions, (pos) => feesOfClosingAt(pos, pos.currentPrice, takerRate));

export const computeTotalFunding = (positions: PortfolioPosition[]): number =>
  sumOf(positions, ({ accumulatedFunding }) => accumulatedFunding ?? 0);

export const computeEffectiveCapital = (wallet: {
  initialBalance: number;
  totalDeposits: number;
  totalWithdrawals: number;
} | null | undefined): number => {
  if (!wallet) return 0;
  return wallet.initialBalance + wallet.totalDeposits - wallet.totalWithdrawals;
};
