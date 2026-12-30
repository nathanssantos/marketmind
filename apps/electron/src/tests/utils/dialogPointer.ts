import { screen, waitFor } from '@testing-library/react';
import { expect } from 'vitest';

const HALF = 0.5;
const EDGE_INSET_PX = 8;

const pointerHits = (element: Element, x: number, y: number): boolean => {
  const hit = document.elementFromPoint(x, y);
  return hit !== null && element.contains(hit);
};

export const isWhatThePointerHits = (element: Element): boolean => {
  const { left, top, right, bottom, width, height } = element.getBoundingClientRect();
  return (
    pointerHits(element, left + width * HALF, top + height * HALF) &&
    pointerHits(element, left + EDGE_INSET_PX, top + EDGE_INSET_PX) &&
    pointerHits(element, right - EDGE_INSET_PX, bottom - EDGE_INSET_PX)
  );
};

export const isInsideViewport = (element: Element): boolean => {
  const { left, top, right, bottom } = element.getBoundingClientRect();
  return top >= 0 && left >= 0 && bottom <= window.innerHeight && right <= window.innerWidth;
};

export const findSettledDialog = async (pageContainer: HTMLElement): Promise<HTMLElement> => {
  const dialog = await screen.findByRole('dialog');
  await waitFor(() => {
    expect(pageContainer.getAttribute('aria-hidden')).toBe('true');
    expect(document.body.style.pointerEvents).toBe('none');
  });
  await Promise.allSettled(dialog.getAnimations().map((animation) => animation.finished));
  return dialog;
};

export const listOpenedBy = (trigger: HTMLElement): HTMLElement => {
  const listbox = document.getElementById(trigger.getAttribute('aria-controls') ?? '');
  if (!listbox?.parentElement) throw new Error('The select has no open list');
  return listbox.parentElement;
};
