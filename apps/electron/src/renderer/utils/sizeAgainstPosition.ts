export type PositionEffect = 'OPEN' | 'CLOSE' | 'REDUCE' | 'REVERSE';

export interface SizedOrder {
  quantity: string;
  effect: PositionEffect;
}

const QUANTITY_EPSILON = 1e-9;
const CLOSE_SNAP_RATIO = 0.01;

const formatWithDecimalsOf = (quantity: number, template: string): string => {
  const [, decimals = ''] = template.split('.');
  return quantity.toFixed(decimals.length);
};

export const sizeAgainstPosition = (sized: string, oppositeQuantity: number | null, stepSize: number): SizedOrder => {
  if (oppositeQuantity === null) return { quantity: sized, effect: 'OPEN' };
  const quantity = parseFloat(sized);
  const closeTolerance = Math.max(stepSize, oppositeQuantity * CLOSE_SNAP_RATIO) + QUANTITY_EPSILON;
  if (Math.abs(quantity - oppositeQuantity) <= closeTolerance) return { quantity: formatWithDecimalsOf(oppositeQuantity, sized), effect: 'CLOSE' };
  return { quantity: sized, effect: quantity < oppositeQuantity ? 'REDUCE' : 'REVERSE' };
};
