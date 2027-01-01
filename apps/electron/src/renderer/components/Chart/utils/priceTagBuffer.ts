
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';

export interface BufferedPriceTag {
  priceText: string;
  y: number;
  fillColor: string;
  textColor?: string;
  width: number;
}

const buffers = new WeakMap<CanvasManager, BufferedPriceTag[]>();

const getBuffer = (manager: CanvasManager): BufferedPriceTag[] => {
  let b = buffers.get(manager);
  if (!b) {
    b = [];
    buffers.set(manager, b);
  }
  return b;
};

export const queuePriceTag = (manager: CanvasManager, tag: BufferedPriceTag): void => {
  getBuffer(manager).push(tag);
};

export const drainPriceTagBuffer = (manager: CanvasManager): BufferedPriceTag[] => {
  return getBuffer(manager).slice();
};

export const peekPriceTagBufferSize = (manager: CanvasManager): number => {
  return buffers.get(manager)?.length ?? 0;
};

export const clearPriceTagBuffer = (manager: CanvasManager): void => {
  const b = buffers.get(manager);
  if (b) b.length = 0;
};
