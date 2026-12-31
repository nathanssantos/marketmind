import {
  TIME_MS,
  alignToIntervalStart,
  countOpenTimesBetween,
  getNextOpenTime,
  getPreviousOpenTime,
  getKlineClose,
  getKlineHigh,
  getKlineLow,
  getKlineVolume,
  type Kline,
  type MarketType,
  type TimeInterval,
} from '@marketmind/types';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  INTERVAL_MS_MAP,
  KLINE_ROLLOVER_GRACE_MS,
  KLINE_ROLLOVER_MAX_SYNTHETIC_BARS,
  KLINE_STREAM_SILENCE_MAX_MS,
  KLINE_STREAM_SILENCE_MIN_MS,
  KLINE_WATCHDOG_TICK_MS,
  MIN_UPDATE_INTERVAL_MS,
} from '../constants/defaults';
import { useConnectionStore } from '../store/connectionStore';
import { useKlineStream } from './useKlineStream';

interface KlineStreamUpdate {
  symbol: string;
  interval: string;
  marketType?: MarketType;
  openTime: number;
  closeTime: number;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
  quoteVolume?: string;
  trades?: number;
  takerBuyBaseVolume?: string;
  takerBuyQuoteVolume?: string;
  isClosed: boolean;
  timestamp: number;
}

interface UseKlineLiveStreamOptions {
  symbol: string;
  timeframe: string;
  marketType: MarketType;
  baseKlines: Kline[] | undefined;
  enabled: boolean;
  refetchKlines: () => Promise<unknown>;
}

export interface KlineSource {
  klinesRef: React.RefObject<Kline[]>;
  subscribe: (cb: () => void) => () => void;
}

interface UseKlineLiveStreamReturn {
  displayKlines: Kline[];
  klineSource: KlineSource;
}

const MIN_REFETCH_INTERVAL_MS = 30_000;

const getIntervalMs = (timeframe: string): number => INTERVAL_MS_MAP[timeframe as TimeInterval] || TIME_MS.MINUTE;

const notifyEverySubscriber = (subscribers: Set<() => void>): void => {
  for (const notify of subscribers) {
    try {
      notify();
    } catch (error) {
      console.warn('[klines] a subscriber failed to draw the tick', error);
    }
  }
};

const synthesizeNextKline = (previous: Kline, openTime: number, nextOpenTime: number): Kline => ({
  openTime,
  closeTime: nextOpenTime - 1,
  open: previous.close,
  high: previous.close,
  low: previous.close,
  close: previous.close,
  volume: '0',
  quoteVolume: '0',
  trades: 0,
  takerBuyBaseVolume: '0',
  takerBuyQuoteVolume: '0',
});

const streamSilenceThresholdMs = (intervalMs: number): number =>
  Math.min(Math.max(2 * intervalMs, KLINE_STREAM_SILENCE_MIN_MS), KLINE_STREAM_SILENCE_MAX_MS);

const missingOpenTimesUpTo = (lastOpenTime: number, expectedOpenTime: number, interval: TimeInterval): number[] => {
  const openTimes: number[] = [];
  for (let openTime = expectedOpenTime; openTime > lastOpenTime && openTimes.length < KLINE_ROLLOVER_MAX_SYNTHETIC_BARS; openTime = getPreviousOpenTime(openTime, interval)) {
    openTimes.unshift(openTime);
  }
  return openTimes;
};

const mergeKlines = (base: Kline[] | undefined, live: Kline[]): Kline[] => {
  if (!base || base.length === 0) return [];
  if (live.length === 0) return base;
  const lastBase = base[base.length - 1];
  if (!lastBase) return base;
  const lastBaseOpenTime = lastBase.openTime;
  const filtered = live.filter((k) => k.openTime >= lastBaseOpenTime);
  if (filtered.length === 0) return base;
  const first = filtered[0];
  if (!first) return base;
  if (first.openTime === lastBaseOpenTime) {
    return [...base.slice(0, -1), ...filtered];
  }
  return [...base, ...filtered];
};

export const useKlineLiveStream = ({
  symbol,
  timeframe,
  marketType,
  baseKlines,
  enabled,
  refetchKlines,
}: UseKlineLiveStreamOptions): UseKlineLiveStreamReturn => {
  const [liveKlines, setLiveKlines] = useState<Kline[]>([]);
  const liveKlinesRef = useRef<Kline[]>([]);
  const baseKlinesRef = useRef<Kline[] | undefined>(baseKlines);
  const pendingUpdateRef = useRef<{ kline: Kline; isFinal: boolean } | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastRefetchRef = useRef<number>(0);
  const lastUpdateRef = useRef<number>(0);
  const lastStreamUpdateAtRef = useRef<number>(Date.now());
  const wsConnected = useConnectionStore((s) => s.wsConnected);
  const wasConnectedRef = useRef<boolean>(wsConnected);
  const timeframeRef = useRef<TimeInterval>(timeframe as TimeInterval);
  const resyncRequestedRef = useRef<boolean>(false);

  useEffect(() => {
    setLiveKlines([]);
    liveKlinesRef.current = [];
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    if (flushTimerRef.current !== null) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    pendingUpdateRef.current = null;
    lastRefetchRef.current = 0;
    lastUpdateRef.current = 0;
    lastStreamUpdateAtRef.current = Date.now();
    timeframeRef.current = timeframe as TimeInterval;
    resyncRequestedRef.current = false;
  }, [symbol, timeframe, marketType]);

  const tickSubscribersRef = useRef<Set<() => void>>(new Set());
  const klinesRef = useRef<Kline[]>([]);

  const processUpdate = useCallback(() => {
    const update = pendingUpdateRef.current;
    if (!update) return;

    const { kline: latestKline } = update;
    lastUpdateRef.current = Date.now();

    const prev = liveKlinesRef.current;
    const lastKline = prev[prev.length - 1];

    let next: Kline[];
    let lengthChanged = false;

    if (prev.length === 0 || !lastKline) {
      next = [latestKline];
      lengthChanged = true;
    } else if (latestKline.openTime === lastKline.openTime) {
      if (
        getKlineClose(latestKline) === getKlineClose(lastKline) &&
        getKlineHigh(latestKline) === getKlineHigh(lastKline) &&
        getKlineLow(latestKline) === getKlineLow(lastKline) &&
        getKlineVolume(latestKline) === getKlineVolume(lastKline)
      ) {
        rafIdRef.current = null;
        pendingUpdateRef.current = null;
        return;
      }
      next = [...prev.slice(0, -1), latestKline];
    } else if (latestKline.openTime > lastKline.openTime) {
      next = [...prev, latestKline];
      lengthChanged = true;
      if (latestKline.openTime > getNextOpenTime(lastKline.openTime, timeframeRef.current)) resyncRequestedRef.current = true;
    } else {
      rafIdRef.current = null;
      pendingUpdateRef.current = null;
      return;
    }

    liveKlinesRef.current = next;
    klinesRef.current = mergeKlines(baseKlinesRef.current, next);

    notifyEverySubscriber(tickSubscribersRef.current);

    if (lengthChanged) setLiveKlines(next);

    rafIdRef.current = null;
    pendingUpdateRef.current = null;
  }, []);

  const handleRealtimeUpdate = useCallback((kline: Kline, isFinal: boolean) => {
    if (isFinal) {
      if (flushTimerRef.current !== null) {
        clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      pendingUpdateRef.current = { kline, isFinal };
      if (rafIdRef.current !== null) cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = requestAnimationFrame(processUpdate);
      return;
    }

    const now = Date.now();
    const timeSinceLastUpdate = now - lastUpdateRef.current;

    if (timeSinceLastUpdate < MIN_UPDATE_INTERVAL_MS) {
      pendingUpdateRef.current = { kline, isFinal };

      flushTimerRef.current ??= setTimeout(() => {
        flushTimerRef.current = null;
        if (pendingUpdateRef.current) {
          if (rafIdRef.current !== null) cancelAnimationFrame(rafIdRef.current);
          rafIdRef.current = requestAnimationFrame(processUpdate);
        }
      }, MIN_UPDATE_INTERVAL_MS);
      return;
    }

    if (flushTimerRef.current !== null) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }

    pendingUpdateRef.current = { kline, isFinal };

    if (rafIdRef.current !== null) cancelAnimationFrame(rafIdRef.current);
    rafIdRef.current = requestAnimationFrame(processUpdate);
  }, [processUpdate]);

  const handleKlineStreamUpdate = useCallback((backendKline: KlineStreamUpdate) => {
    const kline: Kline = {
      openTime: backendKline.openTime,
      closeTime: backendKline.closeTime,
      open: backendKline.open,
      high: backendKline.high,
      low: backendKline.low,
      close: backendKline.close,
      volume: backendKline.volume,
      quoteVolume: backendKline.quoteVolume ?? '0',
      trades: backendKline.trades ?? 0,
      takerBuyBaseVolume: backendKline.takerBuyBaseVolume ?? '0',
      takerBuyQuoteVolume: backendKline.takerBuyQuoteVolume ?? '0',
    };
    lastStreamUpdateAtRef.current = Date.now();
    handleRealtimeUpdate(kline, backendKline.isClosed);
  }, [handleRealtimeUpdate]);

  useKlineStream({ symbol, interval: timeframe as TimeInterval, onKlineUpdate: handleKlineStreamUpdate, enabled, marketType });

  const requestResync = useCallback((now: number): void => {
    if (now - lastRefetchRef.current < MIN_REFETCH_INTERVAL_MS) return;
    lastRefetchRef.current = now;
    lastStreamUpdateAtRef.current = now;
    void refetchKlines();
  }, [refetchKlines]);

  useEffect(() => {
    if (!enabled) return;
    const interval = timeframe as TimeInterval;
    const silenceMs = streamSilenceThresholdMs(getIntervalMs(timeframe));
    const tick = (): void => {
      const klines = klinesRef.current;
      const last = klines[klines.length - 1];
      if (!last) return;
      const now = Date.now();
      const expectedOpenTime = alignToIntervalStart(now, interval);
      const rolloverOverdue = last.openTime < expectedOpenTime && now - expectedOpenTime >= KLINE_ROLLOVER_GRACE_MS;
      const missingBars = rolloverOverdue ? countOpenTimesBetween(last.openTime, expectedOpenTime, interval) : 0;
      if (rolloverOverdue && missingBars > KLINE_ROLLOVER_MAX_SYNTHETIC_BARS) resyncRequestedRef.current = true;
      const canSynthesize = rolloverOverdue && wsConnected && missingBars <= KLINE_ROLLOVER_MAX_SYNTHETIC_BARS && pendingUpdateRef.current === null;
      if (canSynthesize) {
        let previous = last;
        for (const openTime of missingOpenTimesUpTo(last.openTime, expectedOpenTime, interval)) {
          const synthetic = synthesizeNextKline(previous, openTime, getNextOpenTime(openTime, interval));
          pendingUpdateRef.current = { kline: synthetic, isFinal: false };
          processUpdate();
          previous = synthetic;
        }
      }
      if (resyncRequestedRef.current) {
        resyncRequestedRef.current = false;
        requestResync(now);
      }
      if (wsConnected && now - lastStreamUpdateAtRef.current > silenceMs) requestResync(now);
    };
    const timer = setInterval(tick, KLINE_WATCHDOG_TICK_MS);
    return () => clearInterval(timer);
  }, [enabled, timeframe, wsConnected, processUpdate, requestResync]);

  useEffect(() => {
    if (enabled && wsConnected && !wasConnectedRef.current) {
      const now = Date.now();
      lastRefetchRef.current = now;
      lastStreamUpdateAtRef.current = now;
      void refetchKlines();
    }
    wasConnectedRef.current = wsConnected;
  }, [enabled, wsConnected, refetchKlines]);

  useEffect(() => {
    if (!baseKlines || baseKlines.length === 0 || liveKlines.length === 0) return;

    const lastBaseKline = baseKlines[baseKlines.length - 1];
    const firstLiveKline = liveKlines[0];
    if (!lastBaseKline || !firstLiveKline) return;

    const intervalMs = getIntervalMs(timeframe);
    const gap = firstLiveKline.openTime - lastBaseKline.openTime;
    const gapCandles = Math.floor(gap / intervalMs);

    if (gapCandles > 1) {
      const now = Date.now();
      if (now - lastRefetchRef.current > MIN_REFETCH_INTERVAL_MS) {
        lastRefetchRef.current = now;
        void refetchKlines();
      }
    }
  }, [baseKlines, liveKlines, timeframe, refetchKlines]);

  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) cancelAnimationFrame(rafIdRef.current);
      if (flushTimerRef.current !== null) clearTimeout(flushTimerRef.current);
    };
  }, []);

  const displayKlines = useMemo(
    () => mergeKlines(baseKlines, liveKlines),
    [baseKlines, liveKlines],
  );

  useEffect(() => {
    baseKlinesRef.current = baseKlines;
    klinesRef.current = mergeKlines(baseKlines, liveKlinesRef.current);
    notifyEverySubscriber(tickSubscribersRef.current);
  }, [baseKlines]);

  klinesRef.current = displayKlines;

  const klineSource = useMemo<KlineSource>(() => ({
    klinesRef,
    subscribe: (cb) => {
      tickSubscribersRef.current.add(cb);
      return () => { tickSubscribersRef.current.delete(cb); };
    },
  }), []);

  return { displayKlines, klineSource };
};
