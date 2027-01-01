import { ORDER_LINE_LAYOUT } from '@shared/constants';

const DEFAULT_GAP = 2;

interface TagSlot {
  y: number;
  height: number;
}

interface ResolveOptions {
  tags: TagSlot[];
  fixedAnchor?: TagSlot | null;
  chartHeight: number;
  gap?: number;
}

const ANCHOR_INDEX = -1;

interface StackedSlot extends TagSlot {
  index: number;
  fixed: boolean;
}

const withAnchor = (slots: StackedSlot[], anchor: TagSlot): StackedSlot[] => {
  const anchorSlot = { ...anchor, index: ANCHOR_INDEX, fixed: true };
  return [...slots.filter(({ y }) => y < anchor.y), anchorSlot, ...slots.filter(({ y }) => y >= anchor.y)];
};

const pushDownBelowPrevious = (slots: StackedSlot[], gap: number): void => {
  let previousBottom = -Infinity;
  for (const slot of slots) {
    const halfHeight = slot.height / 2;
    if (!slot.fixed && slot.y - halfHeight < previousBottom + gap) slot.y = previousBottom + gap + halfHeight;
    previousBottom = slot.y + halfHeight;
  }
};

const pushUpAboveNext = (slots: StackedSlot[], gap: number): void => {
  let nextTop = Infinity;
  for (const slot of [...slots].reverse()) {
    const halfHeight = slot.height / 2;
    if (!slot.fixed && slot.y + halfHeight > nextTop - gap) slot.y = nextTop - gap - halfHeight;
    nextTop = slot.y - halfHeight;
  }
};

const clampInsideChart = (slots: StackedSlot[], chartHeight: number): void => {
  for (const slot of slots) {
    if (slot.fixed) continue;
    const halfHeight = slot.height / 2;
    slot.y = Math.min(Math.max(slot.y, halfHeight), chartHeight - halfHeight);
  }
};

export const resolvePriceTagCollisions = ({
  tags,
  fixedAnchor = null,
  chartHeight,
  gap = DEFAULT_GAP,
}: ResolveOptions): number[] => {
  const byY = tags.map((tag, index): StackedSlot => ({ ...tag, index, fixed: false })).sort((a, b) => a.y - b.y);
  const slots = fixedAnchor ? withAnchor(byY, fixedAnchor) : byY;

  pushDownBelowPrevious(slots, gap);
  pushUpAboveNext(slots, gap);
  clampInsideChart(slots, chartHeight);

  const resolvedYs = new Array<number>(tags.length);
  for (const { index, y } of slots) {
    if (index !== ANCHOR_INDEX) resolvedYs[index] = y;
  }
  return resolvedYs;
};

export const PRICE_TAG_HEIGHT = ORDER_LINE_LAYOUT.LABEL_HEIGHT;
