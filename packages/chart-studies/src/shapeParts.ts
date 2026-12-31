import type { Drawing, FilledShapeDrawing, ShapePart } from './types';

const FILLED_SHAPE_TYPES: ReadonlySet<Drawing['type']> = new Set<FilledShapeDrawing['type']>([
  'rectangle', 'ellipse', 'area', 'priceRange', 'channel',
]);

const OPPOSITE_PART: Record<ShapePart, ShapePart> = { border: 'fill', fill: 'border' };

export const isShapePart = (value: unknown): value is ShapePart => value === 'border' || value === 'fill';

export const isFilledShape = (drawing: Drawing): drawing is FilledShapeDrawing => FILLED_SHAPE_TYPES.has(drawing.type);

export const showsPart = ({ onlyPart }: Pick<FilledShapeDrawing, 'onlyPart'>, part: ShapePart): boolean =>
  onlyPart === undefined || onlyPart === part;

export const togglePart = ({ onlyPart }: Pick<FilledShapeDrawing, 'onlyPart'>, part: ShapePart): ShapePart | undefined => {
  if (onlyPart === undefined) return OPPOSITE_PART[part];
  return onlyPart === part ? onlyPart : undefined;
};
