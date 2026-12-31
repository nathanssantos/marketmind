import type { PositionSide } from '@marketmind/types';
import { and, eq, gte, or } from 'drizzle-orm';
import { db } from '../../db';
import type { SymbolTrailingStopOverride, TradeExecution } from '../../db/schema';
import { tradeExecutions } from '../../db/schema';

type EntryLifetime = Pick<TradeExecution, 'status' | 'openedAt' | 'closedAt'>;

type LongPlacement = Pick<
  SymbolTrailingStopOverride,
  'trailingActivationModeLong' | 'trailingActivationPercentLong' | 'trailingActivationPriceLong' | 'trailingActivationSetAtLong' | 'manualTrailingActivatedLong'
>;

type ShortPlacement = Pick<
  SymbolTrailingStopOverride,
  'trailingActivationModeShort' | 'trailingActivationPercentShort' | 'trailingActivationPriceShort' | 'trailingActivationSetAtShort' | 'manualTrailingActivatedShort'
>;

export type TrailingPlacementUpdate = Partial<Omit<LongPlacement & ShortPlacement, 'trailingActivationSetAtLong' | 'trailingActivationSetAtShort'>>;

interface SidePlacement {
  mode: 'auto' | 'manual' | null;
  percent: string | null;
  price: string | null;
  setAt: Date | null;
  activated: boolean | null;
}

type SentPlacement = { [Column in Exclude<keyof SidePlacement, 'setAt'>]: SidePlacement[Column] | undefined };

const NOTHING_PLACED: SidePlacement = { mode: null, percent: null, price: null, setAt: null, activated: null };

const endOf = (entry: EntryLifetime): number =>
  entry.status === 'open' || !entry.closedAt ? Infinity : entry.closedAt.getTime();

const placementStillHolds = (setAt: Date, entries: EntryLifetime[]): boolean => {
  const placedAt = setAt.getTime();
  const inOrder = [...entries].sort((a, b) => a.openedAt.getTime() - b.openedAt.getTime());
  const openWhenPlaced = inOrder.filter((entry) => entry.openedAt.getTime() <= placedAt && endOf(entry) >= placedAt);
  const openedLater = inOrder.filter((entry) => entry.openedAt.getTime() > placedAt);
  const firstEntries = openWhenPlaced.length > 0 ? openWhenPlaced : openedLater.slice(0, 1);
  if (firstEntries.length === 0) return true;

  let heldUntil = Math.max(...firstEntries.map(endOf));
  for (const entry of openedLater) {
    if (entry.openedAt.getTime() >= heldUntil) break;
    heldUntil = Math.max(heldUntil, endOf(entry));
  }
  return heldUntil === Infinity;
};

const placementOf = (override: LongPlacement & ShortPlacement, side: PositionSide): SidePlacement =>
  side === 'LONG'
    ? {
        mode: override.trailingActivationModeLong,
        percent: override.trailingActivationPercentLong,
        price: override.trailingActivationPriceLong,
        setAt: override.trailingActivationSetAtLong,
        activated: override.manualTrailingActivatedLong,
      }
    : {
        mode: override.trailingActivationModeShort,
        percent: override.trailingActivationPercentShort,
        price: override.trailingActivationPriceShort,
        setAt: override.trailingActivationSetAtShort,
        activated: override.manualTrailingActivatedShort,
      };

const longColumns = ({ mode, percent, price, setAt, activated }: SidePlacement): LongPlacement => ({
  trailingActivationModeLong: mode,
  trailingActivationPercentLong: percent,
  trailingActivationPriceLong: price,
  trailingActivationSetAtLong: setAt,
  manualTrailingActivatedLong: activated,
});

const shortColumns = ({ mode, percent, price, setAt, activated }: SidePlacement): ShortPlacement => ({
  trailingActivationModeShort: mode,
  trailingActivationPercentShort: percent,
  trailingActivationPriceShort: price,
  trailingActivationSetAtShort: setAt,
  manualTrailingActivatedShort: activated,
});

const placementInForce = async (override: SymbolTrailingStopOverride, side: PositionSide): Promise<SidePlacement> => {
  const placement = placementOf(override, side);
  if (!placement.setAt) return placement;

  const entries = await db
    .select({ status: tradeExecutions.status, openedAt: tradeExecutions.openedAt, closedAt: tradeExecutions.closedAt })
    .from(tradeExecutions)
    .where(and(
      eq(tradeExecutions.walletId, override.walletId),
      eq(tradeExecutions.symbol, override.symbol),
      eq(tradeExecutions.side, side),
      or(
        eq(tradeExecutions.status, 'open'),
        and(eq(tradeExecutions.status, 'closed'), gte(tradeExecutions.closedAt, placement.setAt)),
      ),
    ));
  if (placementStillHolds(placement.setAt, entries)) return placement;

  return { ...placement, mode: placement.price === null ? placement.mode : null, price: null, setAt: null, activated: false };
};

export const withPlacementsInForce = async (override: SymbolTrailingStopOverride): Promise<SymbolTrailingStopOverride> => ({
  ...override,
  ...longColumns(await placementInForce(override, 'LONG')),
  ...shortColumns(await placementInForce(override, 'SHORT')),
});

const afterUpdate = (current: SidePlacement, sent: SentPlacement, now: Date): SidePlacement => {
  const next = { ...current, ...Object.fromEntries(Object.entries(sent).filter(([, value]) => value !== undefined)) };

  if (sent.price) {
    const percentHoldsAnOldClick = current.mode === 'manual' && current.price === null;
    return {
      ...next,
      percent: sent.percent ?? (percentHoldsAnOldClick ? null : current.percent),
      activated: sent.activated ?? false,
      setAt: now,
    };
  }

  const price = next.mode === current.mode ? next.price : null;
  const isPlaced = price !== null || next.activated === true;
  return { ...next, price, setAt: isPlaced ? current.setAt ?? now : null };
};

export const placementColumnsAfter = (
  current: SymbolTrailingStopOverride | null,
  sent: TrailingPlacementUpdate,
): LongPlacement & ShortPlacement => {
  const now = new Date();
  return {
    ...longColumns(afterUpdate(current ? placementOf(current, 'LONG') : NOTHING_PLACED, {
      mode: sent.trailingActivationModeLong,
      percent: sent.trailingActivationPercentLong,
      price: sent.trailingActivationPriceLong,
      activated: sent.manualTrailingActivatedLong,
    }, now)),
    ...shortColumns(afterUpdate(current ? placementOf(current, 'SHORT') : NOTHING_PLACED, {
      mode: sent.trailingActivationModeShort,
      percent: sent.trailingActivationPercentShort,
      price: sent.trailingActivationPriceShort,
      activated: sent.manualTrailingActivatedShort,
    }, now)),
  };
};
