import { ORDER_LINE_LAYOUT } from '@shared/constants';
import type { TrailingStopLine } from './orderLineTypes';

const TAG_SPACE = ORDER_LINE_LAYOUT.LABEL_HEIGHT + ORDER_LINE_LAYOUT.LABEL_BORDER_WIDTH;

export interface TrailingStopTag {
  line: TrailingStopLine;
  levelY: number | null;
  isLevelVisible: boolean;
  tagY: number;
}

export interface DrawnTag {
  y: number;
  height: number;
}

export interface LayOutTrailingStopTagsParams {
  lines: TrailingStopLine[];
  priceToY: (price: number) => number;
  chartHeight: number;
  drawnTags: DrawnTag[];
}

type ShiftDirection = 'up' | 'down';

interface TakenSpace {
  from: number;
  to: number;
}

const spaceTakenByTrailingTag = ({ tagY }: TrailingStopTag): TakenSpace => ({ from: tagY - TAG_SPACE, to: tagY + TAG_SPACE });

const spaceTakenByDrawnTag = ({ y, height }: DrawnTag): TakenSpace => ({ from: y - TAG_SPACE / 2, to: y + height + TAG_SPACE / 2 });

const spaceAt = (tagY: number, taken: TakenSpace[]): TakenSpace | undefined => taken.find(({ from, to }) => tagY > from && tagY < to);

const shiftPast = (tagY: number, direction: ShiftDirection, taken: TakenSpace[]): number => {
  let freeY = tagY;
  for (let blocking = spaceAt(freeY, taken); blocking; blocking = spaceAt(freeY, taken)) {
    freeY = direction === 'down' ? blocking.to : blocking.from;
  }
  return freeY;
};

const isHiddenBehindANearerLevel = (tag: TrailingStopTag, tags: TrailingStopTag[]): boolean => {
  const { levelY } = tag;
  if (levelY === null || tag.isLevelVisible) return false;
  return tags.some(other =>
    other.line.side === tag.line.side &&
    !other.isLevelVisible &&
    other.levelY !== null &&
    (other.levelY < 0) === (levelY < 0) &&
    Math.abs(other.levelY) < Math.abs(levelY)
  );
};

export const layOutTrailingStopTags = ({ lines, priceToY, chartHeight, drawnTags }: LayOutTrailingStopTagsParams): TrailingStopTag[] => {
  const highestTagY = TAG_SPACE / 2;
  const lowestTagY = chartHeight - TAG_SPACE / 2;
  const takenByDrawnTags = drawnTags.map(spaceTakenByDrawnTag);
  const placed: TrailingStopTag[] = [];

  const placeAtFreeY = (tag: TrailingStopTag): void => {
    const taken = [...takenByDrawnTags, ...placed.map(spaceTakenByTrailingTag)];
    const inward: ShiftDirection = tag.tagY === lowestTagY ? 'up' : 'down';
    const outward: ShiftDirection = inward === 'up' ? 'down' : 'up';
    const freeY = [shiftPast(tag.tagY, inward, taken), shiftPast(tag.tagY, outward, taken)]
      .find(y => y >= highestTagY && y <= lowestTagY);
    placed.push({ ...tag, tagY: freeY ?? tag.tagY });
  };

  const located = lines.map((line): TrailingStopTag => {
    const levelY = line.activationPrice === null ? null : priceToY(line.activationPrice);
    const isLevelVisible = levelY !== null && levelY >= 0 && levelY <= chartHeight;
    return { line, levelY, isLevelVisible, tagY: Math.min(Math.max(levelY ?? 0, highestTagY), lowestTagY) };
  });

  for (const tag of located.filter(({ isLevelVisible }) => isLevelVisible).sort((a, b) => a.tagY - b.tagY)) {
    const overlapsAnotherTrailingTag = spaceAt(tag.tagY, placed.map(spaceTakenByTrailingTag)) !== undefined;
    if (overlapsAnotherTrailingTag) placeAtFreeY(tag);
    else placed.push(tag);
  }
  for (const tag of located) {
    if (!tag.isLevelVisible && !isHiddenBehindANearerLevel(tag, located)) placeAtFreeY(tag);
  }

  return placed.sort((a, b) => a.tagY - b.tagY);
};
