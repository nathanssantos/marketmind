import type { ServerToClientEvents } from '@marketmind/types';
import { useEffect, useRef, useState } from 'react';
import { isPanActive } from '../store/panActivityStore';
import { getPolicyFor, type LiveStreamEvent, type LiveStreamPolicy } from '../services/liveStreamPolicies';
import { perfMonitor } from '../utils/canvas/perfMonitor';
import { shallowEqual } from '../utils/equality';
import { useSocketEvent } from './socket';

const SAME_PAYLOAD_BY_POLICY: Record<
  NonNullable<LiveStreamPolicy['coalesce']>,
  (next: unknown, published: unknown) => boolean
> = {
  off: () => false,
  shallow: shallowEqual,
};

export interface UseLiveStreamOptions<E extends LiveStreamEvent> {
  enabled?: boolean;
  accepts?: (payload: Parameters<ServerToClientEvents[E]>[0]) => boolean;
  isSamePayload?: (next: Parameters<ServerToClientEvents[E]>[0], published: Parameters<ServerToClientEvents[E]>[0]) => boolean;
  onRawTick?: (payload: Parameters<ServerToClientEvents[E]>[0]) => void;
}

export const useLiveStream = <E extends LiveStreamEvent>(
  event: E,
  options: UseLiveStreamOptions<E> = {},
): Parameters<ServerToClientEvents[E]>[0] | null => {
  type Payload = Parameters<ServerToClientEvents[E]>[0];
  const { enabled = true, onRawTick, accepts, isSamePayload } = options;
  const policy = getPolicyFor(event);
  const [value, setValue] = useState<Payload | null>(null);
  const lastPublishedRef = useRef<Payload | null>(null);
  const pendingPayloadRef = useRef<Payload | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastFlushAtRef = useRef<number | null>(null);

  const flush = (): void => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const next = pendingPayloadRef.current;
    pendingPayloadRef.current = null;
    if (next === null) return;

    const { coalesce = 'off' } = policy;
    const isSame = isSamePayload ?? SAME_PAYLOAD_BY_POLICY[coalesce];
    if (lastPublishedRef.current !== null && isSame(next, lastPublishedRef.current)) {
      lastFlushAtRef.current = performance.now();
      return;
    }

    lastPublishedRef.current = next;
    lastFlushAtRef.current = performance.now();
    perfMonitor.recordLiveStreamFlushed(event);
    setValue(next);
  };

  useSocketEvent(
    event,
    ((payload: Payload) => {
      if (accepts && !accepts(payload)) return;
      perfMonitor.recordLiveStreamReceived(event);
      if (onRawTick) {
        try {
          onRawTick(payload);
        } catch (error) {
          console.warn(`[live stream] the raw tick handler of ${event} threw`, error);
        }
      }
      pendingPayloadRef.current = payload;

      const { throttleMs, panMultiplier = 1 } = policy;
      const waitMs = isPanActive() ? throttleMs * panMultiplier : throttleMs;
      const sinceLastFlushMs = lastFlushAtRef.current === null ? Infinity : performance.now() - lastFlushAtRef.current;

      if (timerRef.current !== null) return;
      if (sinceLastFlushMs >= waitMs) flush();
      else timerRef.current = setTimeout(flush, waitMs - sinceLastFlushMs);
    }),
    enabled,
  );

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  return value;
};
