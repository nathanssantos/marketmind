import { fractionOf, isDrawingType, mapDrawingAnchors, resolveDrawingIndices, type AnchorPoint } from './anchors';
import { DEFAULT_FONT_SIZE } from './constants';
import { klineIndexAt, klineTimeAt, type KlineWithTime } from './klineTimeline';
import { isShapePart } from './shapeParts';
import type { Drawing, DrawingBase, DrawingType } from './types';

type DrawingIdentity = Pick<DrawingBase, 'id' | 'symbol' | 'interval' | 'visible' | 'locked' | 'zIndex' | 'createdAt' | 'updatedAt'>;

const FIELD_DEFAULTS: Partial<Record<DrawingType, object>> = {
  text: { text: '', fontSize: DEFAULT_FONT_SIZE, fontWeight: 'normal', textDecoration: 'none' },
  fibonacci: { direction: 'up', levels: [] },
  pencil: { points: [] },
  highlighter: { points: [] },
};

const IDENTITY_FIELDS: ReadonlySet<string> = new Set<keyof DrawingIdentity | 'type'>([
  'id', 'type', 'symbol', 'interval', 'visible', 'locked', 'zIndex', 'createdAt', 'updatedAt',
]);

export const serializeDrawingData = (drawing: Drawing): string => {
  const data = Object.fromEntries(Object.entries(drawing).filter(([field]) => !IDENTITY_FIELDS.has(field)));
  return JSON.stringify({ ...data, timesAtBarStart: true });
};

const anchorsOf = (drawing: Drawing): AnchorPoint[] => {
  const anchors: AnchorPoint[] = [];
  mapDrawingAnchors(drawing, (anchor) => {
    anchors.push(anchor);
    return anchor;
  });
  return anchors;
};

const withRoundedTimesAtBarStart = (drawing: Drawing, klines: readonly KlineWithTime[]): Drawing =>
  mapDrawingAnchors(drawing, (anchor) => {
    if (anchor.time === undefined || fractionOf(anchor.index) === 0) return anchor;
    const bar = klineIndexAt(klines, anchor.time);
    if (bar === undefined) return anchor;
    const index = bar + anchor.index - Math.round(anchor.index);
    return { ...anchor, index, time: klineTimeAt(klines, index) };
  });

const withMissingTimes = (drawing: Drawing, klines: readonly KlineWithTime[]): Drawing => {
  const anchors = anchorsOf(drawing);
  if (anchors.every(({ time }) => time !== undefined)) return drawing;
  const reference = anchors.find(({ time }) => time !== undefined);
  const referenceBar = reference?.time === undefined ? undefined : klineIndexAt(klines, reference.time);
  const shift = reference && referenceBar !== undefined ? referenceBar - Math.floor(reference.index) : 0;
  return mapDrawingAnchors(drawing, (anchor) => {
    if (anchor.time !== undefined) return anchor;
    const index = anchor.index + shift;
    return { ...anchor, index, time: klineTimeAt(klines, index) };
  });
};

export const deserializeDrawingData = (
  type: DrawingType,
  dataStr: string,
  base: DrawingIdentity,
  klines: readonly KlineWithTime[] = [],
): Drawing | null => {
  if (!isDrawingType(type)) return null;
  try {
    const { timesAtBarStart, onlyPart, ...fields } = JSON.parse(dataStr) as Record<string, unknown>;
    const saved = {
      ...FIELD_DEFAULTS[type],
      ...fields,
      ...(isShapePart(onlyPart) && { onlyPart }),
      ...base,
      type,
    } as unknown as Drawing;
    if (!anchorsOf(saved).every(({ index, price }) => Number.isFinite(index) && Number.isFinite(price))) return null;
    const timed = withMissingTimes(saved, klines);
    return resolveDrawingIndices(timesAtBarStart === true ? timed : withRoundedTimesAtBarStart(timed, klines), klines);
  } catch {
    return null;
  }
};
