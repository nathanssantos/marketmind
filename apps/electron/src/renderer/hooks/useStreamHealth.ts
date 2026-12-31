import type { MarketType } from '@marketmind/types';
import { useEffect, useRef, useState } from 'react';
import { SLEEP_CHECK_INTERVAL_MS, SLEEP_GAP_MS } from '../utils/sleepRecorder';
import { useSocketEvent } from './socket';
import { useOnChange } from './useOnChange';

const LOCAL_SILENCE_THRESHOLD_MS = 60_000;

export type StreamHealthStatus = 'healthy' | 'degraded';

type DegradedSource = 'backend' | 'local-silence';

export interface UseStreamHealthResult {
  status: StreamHealthStatus;
  reason: string | null;
  lastMessageAt: number | null;
}

export interface UseStreamHealthOptions {
  symbol: string;
  interval: string;
  marketType: MarketType;
  enabled?: boolean;
}

export const useStreamHealth = ({
  symbol,
  interval,
  marketType,
  enabled = true,
}: UseStreamHealthOptions): UseStreamHealthResult => {
  const [status, setStatus] = useState<StreamHealthStatus>('healthy');
  const [reason, setReason] = useState<string | null>(null);
  const [lastMessageAt, setLastMessageAt] = useState<number | null>(null);
  const lastMessageAtRef = useRef<number | null>(null);
  const silenceNotCountedMsRef = useRef(0);
  const degradedSourceRef = useRef<DegradedSource | null>(null);

  useOnChange([symbol, interval, marketType], () => {
    setStatus('healthy');
    setReason(null);
    setLastMessageAt(null);
  });

  useEffect(() => {
    lastMessageAtRef.current = null;
    degradedSourceRef.current = null;
  }, [symbol, interval, marketType]);

  useSocketEvent(
    'stream:health',
    (payload) => {
      if (payload.symbol !== symbol || payload.interval !== interval || payload.marketType !== marketType) return;
      degradedSourceRef.current = payload.status === 'degraded' ? 'backend' : null;
      setStatus(payload.status);
      setReason(payload.reason ?? null);
      if (payload.lastMessageAt) {
        setLastMessageAt(payload.lastMessageAt);
        lastMessageAtRef.current = payload.lastMessageAt;
        silenceNotCountedMsRef.current = 0;
      }
    },
    enabled && !!symbol && !!interval,
  );

  useSocketEvent(
    'kline:update',
    (kline) => {
      if (kline.symbol !== symbol || kline.interval !== interval) return;
      if (kline.marketType !== marketType) return;
      lastMessageAtRef.current = Date.now();
      silenceNotCountedMsRef.current = 0;
      if (degradedSourceRef.current !== 'local-silence') return;
      degradedSourceRef.current = null;
      setStatus('healthy');
      setReason(null);
    },
    enabled && !!symbol && !!interval,
  );

  useEffect(() => {
    if (!enabled || !symbol || !interval) return;
    let lastCheckAt = Date.now();
    const checkLocalSilence = (): void => {
      const now = Date.now();
      const wasSuspended = now - lastCheckAt > SLEEP_GAP_MS;
      lastCheckAt = now;
      const last = lastMessageAtRef.current;
      if (last === null) return;
      if (wasSuspended) silenceNotCountedMsRef.current = now - last;
      if (now - last - silenceNotCountedMsRef.current > LOCAL_SILENCE_THRESHOLD_MS) {
        degradedSourceRef.current ??= 'local-silence';
        setStatus((prev) => (prev === 'degraded' ? prev : 'degraded'));
        setReason((prev) => prev ?? 'local-silence-timeout');
      }
    };
    const id = setInterval(checkLocalSilence, SLEEP_CHECK_INTERVAL_MS);
    return () => clearInterval(id);
  }, [enabled, symbol, interval]);

  return { status, reason, lastMessageAt };
};
