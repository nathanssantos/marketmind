import type { MarketType, PositionSide } from '@marketmind/types';
import { isEntryFeeInQuoteAsset } from './entryFeeInQuoteAsset';
import type { PortfolioPosition } from './portfolioTypes';

export interface OpenExecutionInput {
  id: string;
  symbol: string;
  side: PositionSide;
  quantity: string | number;
  entryPrice: string | number;
  stopLoss?: string | number | null;
  takeProfit?: string | number | null;
  setupType?: string | null;
  openedAt: string | Date;
  status: string | null;
  marketType?: MarketType | null;
  leverage?: number | null;
  entryFee?: string | number | null;
  commissionAsset?: string | null;
  accumulatedFunding?: string | number | null;
}

const num = (v: string | number | null | undefined, fallback = 0): number => {
  if (v === null || v === undefined || v === '') return fallback;
  const n = typeof v === 'string' ? parseFloat(v) : v;
  return Number.isFinite(n) ? n : fallback;
};

export const buildPortfolioPositions = (
  executions: OpenExecutionInput[],
  centralizedPrices: Record<string, number | undefined>,
  tickerPrices: Record<string, string | number | undefined>,
): PortfolioPosition[] => {
  const open = executions.filter((e) => e.status === 'open');
  const groups = new Map<string, OpenExecutionInput[]>();

  for (const e of open) {
    const key = `${e.symbol}-${e.side}`;
    const group = groups.get(key) ?? [];
    group.push(e);
    groups.set(key, group);
  }

  const out: PortfolioPosition[] = [];
  for (const group of groups.values()) {
    const primary = group[0];
    if (!primary) continue;

    const totalQty = group.reduce((sum, e) => sum + num(e.quantity), 0);
    const weightedNumerator = group.reduce((sum, e) => sum + num(e.entryPrice) * num(e.quantity), 0);
    const avgPrice = weightedNumerator / (totalQty || 1);
    const groupEntryFee = group.filter(isEntryFeeInQuoteAsset).reduce((sum, e) => sum + num(e.entryFee), 0);
    const notionalWithUnknownEntryFee = group
      .filter((e) => !isEntryFeeInQuoteAsset(e))
      .reduce((sum, e) => sum + num(e.entryPrice) * num(e.quantity), 0);

    const centralPrice = centralizedPrices[primary.symbol];
    const tickerPrice = tickerPrices[primary.symbol];
    const currentPrice =
      centralPrice ?? (tickerPrice !== undefined && tickerPrice !== null ? num(tickerPrice) : avgPrice);

    const pnl =
      primary.side === 'LONG'
        ? (currentPrice - avgPrice) * totalQty
        : (avgPrice - currentPrice) * totalQty;

    const leverage = primary.leverage ?? 1;
    const directionalPnlPct = avgPrice > 0 ? ((currentPrice - avgPrice) / avgPrice) * 100 * leverage : 0;
    const adjustedPnlPercent = primary.side === 'LONG' ? directionalPnlPct : -directionalPnlPct;

    out.push({
      id: primary.id,
      symbol: primary.symbol,
      side: primary.side,
      quantity: totalQty,
      avgPrice,
      currentPrice,
      pnl,
      pnlPercent: adjustedPnlPercent,
      stopLoss: primary.stopLoss !== null && primary.stopLoss !== undefined ? num(primary.stopLoss) : undefined,
      takeProfit:
        primary.takeProfit !== null && primary.takeProfit !== undefined ? num(primary.takeProfit) : undefined,
      setupType: primary.setupType ?? undefined,
      openedAt: new Date(primary.openedAt),
      status: 'open',
      marketType: primary.marketType ?? 'FUTURES',
      isAutoTrade: !!primary.setupType,
      count: group.length,
      leverage,
      entryFee: groupEntryFee,
      notionalWithUnknownEntryFee,
      accumulatedFunding: group.reduce((sum, e) => sum + num(e.accumulatedFunding), 0),
    });
  }
  return out;
};

const entryFeesOf = (pos: PortfolioPosition, takerRate: number): number => {
  const unknownNotional = pos.notionalWithUnknownEntryFee ?? 0;
  const knownNotional = pos.avgPrice * pos.quantity - unknownNotional;
  const knownFees = pos.entryFee > 0 ? pos.entryFee : knownNotional * takerRate;
  return knownFees + unknownNotional * takerRate;
};

const positionFeesAtExit = (
  pos: PortfolioPosition,
  exitPrice: number,
  takerRate: number,
): number => {
  const exitNotional = exitPrice * pos.quantity;
  const exitFee = exitNotional * takerRate;
  return entryFeesOf(pos, takerRate) + exitFee;
};

export const computeStopProtectedPnl = (
  positions: PortfolioPosition[],
  takerRate: number,
): { total: number; positionsWithStops: number } => {
  let total = 0;
  let positionsWithStops = 0;
  for (const pos of positions) {
    if (!pos.stopLoss) continue;
    positionsWithStops += 1;
    const gross = pos.side === 'LONG'
      ? (pos.stopLoss - pos.avgPrice) * pos.quantity
      : (pos.avgPrice - pos.stopLoss) * pos.quantity;
    total += gross - positionFeesAtExit(pos, pos.stopLoss, takerRate) + (pos.accumulatedFunding ?? 0);
  }
  return { total, positionsWithStops };
};

export const computeTpProjectedProfit = (
  positions: PortfolioPosition[],
  takerRate: number,
): { total: number; positionsWithTp: number } => {
  let total = 0;
  let positionsWithTp = 0;
  for (const pos of positions) {
    if (!pos.takeProfit) continue;
    positionsWithTp += 1;
    const gross = pos.side === 'LONG'
      ? (pos.takeProfit - pos.avgPrice) * pos.quantity
      : (pos.avgPrice - pos.takeProfit) * pos.quantity;
    total += gross - positionFeesAtExit(pos, pos.takeProfit, takerRate) + (pos.accumulatedFunding ?? 0);
  }
  return { total, positionsWithTp };
};

export const computeTotalExposure = (positions: PortfolioPosition[]): number =>
  positions.reduce((sum, pos) => sum + pos.avgPrice * pos.quantity, 0);

export const computeTotalMargin = (positions: PortfolioPosition[]): number =>
  positions.reduce((sum, pos) => sum + (pos.avgPrice * pos.quantity) / (pos.leverage || 1), 0);

export const hasLeveragedPosition = (positions: PortfolioPosition[]): boolean =>
  positions.some((pos) => pos.leverage > 1);

export const computeTotalFees = (
  positions: PortfolioPosition[],
  takerRate: number,
): number => {
  let total = 0;
  for (const pos of positions) {
    const exitNotional = pos.currentPrice * pos.quantity;
    const estimatedExitFee = exitNotional * takerRate;
    total += entryFeesOf(pos, takerRate) + estimatedExitFee;
  }
  return total;
};

export const computeTotalFunding = (positions: PortfolioPosition[]): number =>
  positions.reduce((total, { accumulatedFunding }) => total + (accumulatedFunding ?? 0), 0);

export const computeEffectiveCapital = (wallet: {
  initialBalance: number;
  totalDeposits: number;
  totalWithdrawals: number;
} | null | undefined): number => {
  if (!wallet) return 0;
  return wallet.initialBalance + wallet.totalDeposits - wallet.totalWithdrawals;
};
