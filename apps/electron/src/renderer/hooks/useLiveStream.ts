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
  initialValue?: Parameters<ServerToClientEvents[E]>[0] | null;
  policyOverride?: Partial<LiveStreamPolicy>;
  accepts?: (payload: Parameters<ServerToClientEvents[E]>[0]) => boolean;
  isSamePayload?: (next: Parameters<ServerToClientEvents[E]>[0], published: Parameters<ServerToClientEvents[E]>[0]) => boolean;
  onRawTick?: (payload: Parameters<ServerToClientEvents[E]>[0]) => void;
}

export const useLiveStream = <E extends LiveStreamEvent>(
  event: E,
  options: UseLiveStreamOptions<E> = {},
): Parameters<ServerToClientEvents[E]>[0] | null => {
  const { enabled = true, initialValue = null, policyOverride, onRawTick, accepts, isSamePayload } = options;
  const onRawTickRef = useRef(onRawTick);
  onRawTickRef.current = onRawTick;

  const policy = useRef<LiveStreamPolicy>({ ...getPolicyFor(event), ...policyOverride });
  policy.current = { ...getPolicyFor(event), ...policyOverride };

  type Payload = Parameters<ServerToClientEvents[E]>[0];
  const [value, setValue] = useState<Payload | null>(initialValue);
  const lastPublishedRef = useRef<Payload | null>(initialValue);
  const pendingPayloadRef = useRef<Payload | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastFlushAtRef = useRef<number | null>(null);

  useEffect(() => {
    setValue(initialValue);
    lastPublishedRef.current = initialValue;
    pendingPayloadRef.current = null;
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    lastFlushAtRef.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event]);

  useSocketEvent(
    event,
    ((payload: Payload) => {
      if (accepts && !accepts(payload)) return;
      perfMonitor.recordLiveStreamReceived(event);
      if (onRawTickRef.current) {
        try {
          onRawTickRef.current(payload);
        } catch (error) {
          console.warn(`[live stream] the raw tick handler of ${event} threw`, error);
        }
      }
      pendingPayloadRef.current = payload;

      const { throttleMs, panMultiplier = 1 } = policy.current;
      const effectiveThrottle = isPanActive() && panMultiplier > 1
        ? throttleMs * panMultiplier
        : throttleMs;

      if (effectiveThrottle === 0) {
        flush();
        return;
      }

      if (lastFlushAtRef.current === null) {
        flush();
        return;
      }

      const now = performance.now();
      const sinceLastFlush = now - lastFlushAtRef.current;
      if (sinceLastFlush >= effectiveThrottle && timerRef.current === null) {
        flush();
        return;
      }

      if (timerRef.current === null) {
        const delay = Math.max(0, effectiveThrottle - sinceLastFlush);
        timerRef.current = setTimeout(flush, delay);
      }
    }),
    enabled,
  );

  function flush(): void {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const next = pendingPayloadRef.current;
    pendingPayloadRef.current = null;
    if (next === null) return;

    const { coalesce = 'off' } = policy.current;
    const isSame = isSamePayload ?? SAME_PAYLOAD_BY_POLICY[coalesce];
    if (lastPublishedRef.current !== null && isSame(next, lastPublishedRef.current)) {
      lastFlushAtRef.current = performance.now();
      return;
    }

    lastPublishedRef.current = next;
    lastFlushAtRef.current = performance.now();
    perfMonitor.recordLiveStreamFlushed(event);
    setValue(next);
  }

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
