const LIST_GAP_PX = 8;
const VIEWPORT_MARGIN_PX = 8;
const MAX_LIST_HEIGHT_PX = 400;

export interface TriggerSnapshot {
  top: number;
  bottom: number;
  left: number;
  width: number;
  viewportHeight: number;
  fontSize: string;
  lineHeight: string;
}

export interface ListAnchor {
  top: number;
  left: number;
  width: number;
}

export interface ListPlacement {
  top: string;
  bottom: string;
  left: string;
  width: string;
  maxHeight: string;
}

const spaceBelow = (trigger: TriggerSnapshot): number => trigger.viewportHeight - trigger.bottom - LIST_GAP_PX - VIEWPORT_MARGIN_PX;
const spaceAbove = (trigger: TriggerSnapshot): number => trigger.top - LIST_GAP_PX - VIEWPORT_MARGIN_PX;

export const captureTriggerSnapshot = (container: HTMLElement): TriggerSnapshot => {
  const { top, bottom, left, width } = container.getBoundingClientRect();
  const { fontSize, lineHeight } = getComputedStyle(container);
  return { top, bottom, left, width, viewportHeight: window.innerHeight, fontSize, lineHeight };
};

export const measureListAnchor = (container: HTMLElement, openUpwards: boolean): ListAnchor => {
  const rect = container.getBoundingClientRect();
  return {
    top: openUpwards ? rect.top - LIST_GAP_PX : rect.bottom + LIST_GAP_PX,
    left: rect.left,
    width: rect.width,
  };
};

const fullListHeight = (list: HTMLElement): number =>
  Math.min(list.scrollHeight + list.offsetHeight - list.clientHeight, MAX_LIST_HEIGHT_PX);

export const fitsBetterAbove = ({ list, trigger, prefersAbove }: { list: HTMLElement; trigger: TriggerSnapshot; prefersAbove: boolean }): boolean => {
  const preferredSpace = prefersAbove ? spaceAbove(trigger) : spaceBelow(trigger);
  const oppositeSpace = prefersAbove ? spaceBelow(trigger) : spaceAbove(trigger);
  if (fullListHeight(list) <= preferredSpace || oppositeSpace <= preferredSpace) return prefersAbove;
  return !prefersAbove;
};

export const placeListInsideWindow = (trigger: TriggerSnapshot, opensAbove: boolean): ListPlacement => {
  const availableSpace = opensAbove ? spaceAbove(trigger) : spaceBelow(trigger);
  return {
    top: opensAbove ? 'auto' : `${trigger.bottom + LIST_GAP_PX}px`,
    bottom: opensAbove ? `${trigger.viewportHeight - trigger.top + LIST_GAP_PX}px` : 'auto',
    left: `${trigger.left}px`,
    width: `${trigger.width}px`,
    maxHeight: `${Math.max(Math.min(availableSpace, MAX_LIST_HEIGHT_PX), 0)}px`,
  };
};

export const placeListAtAnchor = (anchor: ListAnchor, opensAbove: boolean): ListPlacement => ({
  top: opensAbove ? 'auto' : `${anchor.top}px`,
  bottom: opensAbove ? `calc(100vh - ${anchor.top}px)` : 'auto',
  left: `${anchor.left}px`,
  width: `${anchor.width}px`,
  maxHeight: `${MAX_LIST_HEIGHT_PX}px`,
});
