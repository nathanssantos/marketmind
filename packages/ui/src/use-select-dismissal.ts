import { trackDismissableElement } from '@zag-js/dismissable';
import { useEffect } from 'react';
import type { RefObject } from 'react';
import type { TriggerSnapshot } from './select-placement';

interface SelectDismissalOptions {
  isOpen: boolean;
  close: () => void;
  rendersInDialogLayer: boolean;
  triggerSnapshot: TriggerSnapshot | null;
  containerRef: RefObject<HTMLDivElement | null>;
  dropdownRef: RefObject<HTMLDivElement | null>;
  triggerRef: RefObject<HTMLButtonElement | null>;
}

export const useSelectDismissal = ({
  isOpen,
  close,
  rendersInDialogLayer,
  triggerSnapshot,
  containerRef,
  dropdownRef,
  triggerRef,
}: SelectDismissalOptions): void => {
  useEffect(() => {
    if (!isOpen) return;

    const closeOnClickOutside = (event: MouseEvent): void => {
      const target = event.target as Node;
      if (containerRef.current?.contains(target) || dropdownRef.current?.contains(target)) return;
      close();
    };

    document.addEventListener('mousedown', closeOnClickOutside);
    return () => document.removeEventListener('mousedown', closeOnClickOutside);
  }, [isOpen, close, containerRef, dropdownRef]);

  useEffect(() => {
    const list = dropdownRef.current;
    if (!isOpen || !rendersInDialogLayer || !list) return;

    return trackDismissableElement(list, {
      type: 'listbox',
      onDismiss: close,
      onInteractOutside: (event) => event.preventDefault(),
    });
  }, [isOpen, close, rendersInDialogLayer, dropdownRef]);

  useEffect(() => {
    if (!isOpen || !rendersInDialogLayer || !triggerSnapshot) return;

    const triggerStayedInPlace = (): boolean => {
      const rect = containerRef.current?.getBoundingClientRect();
      return rect?.top === triggerSnapshot.top && rect.left === triggerSnapshot.left;
    };

    const closeWhenTriggerMoves = (event: Event): void => {
      if (event.type === 'scroll' && triggerStayedInPlace()) return;
      if (event.target instanceof Node && !event.target.contains(containerRef.current)) return;
      close();
    };

    window.addEventListener('scroll', closeWhenTriggerMoves, true);
    window.addEventListener('resize', closeWhenTriggerMoves);

    return () => {
      window.removeEventListener('scroll', closeWhenTriggerMoves, true);
      window.removeEventListener('resize', closeWhenTriggerMoves);
    };
  }, [isOpen, close, rendersInDialogLayer, triggerSnapshot, containerRef]);

  useEffect(() => {
    if (!isOpen) return;

    const closeBeforeTheDialogReacts = (event: KeyboardEvent): void => {
      const leavesTheDialogLayer =
        event.key === 'Tab' && rendersInDialogLayer && dropdownRef.current?.contains(event.target as Node);
      if (event.key !== 'Escape' && !leavesTheDialogLayer) return;

      event.stopPropagation();
      close();
      triggerRef.current?.focus();
    };

    window.addEventListener('keydown', closeBeforeTheDialogReacts, true);
    return () => window.removeEventListener('keydown', closeBeforeTheDialogReacts, true);
  }, [isOpen, close, rendersInDialogLayer, dropdownRef, triggerRef]);
};
