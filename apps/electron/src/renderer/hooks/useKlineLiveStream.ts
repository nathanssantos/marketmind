import { INTERVAL_MS, TIME_MS, getNextOpenTime, type Kline, type KlineUpdatePayload, type MarketType, type TimeInterval } from '@marketmind/types';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  KLINE_ROLLOVER_MAX_SYNTHETIC_BARS,
  KLINE_STREAM_SILENCE_MAX_MS,
  KLINE_STREAM_SILENCE_MIN_MS,
  KLINE_WATCHDOG_TICK_MS,
} from '../constants/defaults';
import { useConnectionStore } from '../store/connectionStore';
import { countOverdueKlines, placeholdersUpToNow } from './klineFeed/klineRollover';
import { KlineResync } from './klineFeed/KlineResync';
import { KlineUpdateThrottle } from './klineFeed/KlineUpdateThrottle';
import { LiveKlineSeries, mergeKlines, type KlineSource } from './klineFeed/LiveKlineSeries';
import { useKlineStream } from './useKlineStream';

interface KlineFeed {
  symbol: string;
  timeframe: TimeInterval;
  marketType: MarketType;
}

interface UseKlineLiveStreamOptions extends KlineFeed {
  baseKlines: Kline[] | undefined;
  enabled: boolean;
  refetchKlines: () => Promise<unknown>;
}

interface UseKlineLiveStreamReturn {
  displayKlines: Kline[];
  klineSource: KlineSource;
}

const NO_KLINES: Kline[] = [];

const streamSilenceThresholdMs = (interval: TimeInterval): number =>
  Math.min(Math.max(2 * (INTERVAL_MS[interval] || TIME_MS.MINUTE), KLINE_STREAM_SILENCE_MIN_MS), KLINE_STREAM_SILENCE_MAX_MS);

const klineOfUpdate = (update: KlineUpdatePayload): Kline => ({
  openTime: update.openTime,
  closeTime: update.closeTime,
  open: update.open,
  high: update.high,
  low: update.low,
  close: update.close,
  volume: update.volume,
  quoteVolume: update.quoteVolume,
  trades: update.trades,
  takerBuyBaseVolume: update.takerBuyBaseVolume,
  takerBuyQuoteVolume: update.takerBuyQuoteVolume,
});

export const useKlineLiveStream = ({
  symbol,
  timeframe,
  marketType,
  baseKlines,
  enabled,
  refetchKlines,
}: UseKlineLiveStreamOptions): UseKlineLiveStreamReturn => {
  const feed = useMemo<KlineFeed>(() => ({ symbol, timeframe, marketType }), [symbol, timeframe, marketType]);
  const [appended, setAppended] = useState<{ feed: KlineFeed | null; klines: Kline[] }>({ feed: null, klines: NO_KLINES });
  const [series] = useState(() => new LiveKlineSeries());
  const [resync] = useState(() => new KlineResync());
  const wsConnected = useConnectionStore((s) => s.wsConnected);
  const wasConnectedRef = useRef(wsConnected);

  const applyKline = useCallback((kline: Kline): void => {
    const change = series.apply(kline, timeframe);
    if (change.leftHole) resync.wantOnNextCheck();
    if (change.appended) setAppended({ feed, klines: series.getLiveKlines() });
  }, [series, resync, feed, timeframe]);

  const throttle = useMemo(() => new KlineUpdateThrottle(applyKline), [applyKline]);

  useEffect(() => {
    series.dropLiveKlines();
    resync.restart();
    return () => throttle.cancel();
  }, [series, resync, throttle]);

  useEffect(() => {
    series.setHistory(baseKlines);
  }, [series, baseKlines]);

  const handleStreamUpdate = useCallback((update: KlineUpdatePayload): void => {
    resync.noteStreamUpdate();
    throttle.push(klineOfUpdate(update), update.isClosed);
  }, [resync, throttle]);

  useKlineStream({ symbol, interval: timeframe, onKlineUpdate: handleStreamUpdate, enabled, marketType });

  useEffect(() => {
    if (!enabled) return;
    const silenceMs = streamSilenceThresholdMs(timeframe);

    const check = (): void => {
      const last = series.getKlines().at(-1);
      if (!last) return;
      const now = Date.now();
      const overdue = countOverdueKlines(last, timeframe, now);
      if (overdue > KLINE_ROLLOVER_MAX_SYNTHETIC_BARS) resync.wantOnNextCheck();
      else if (overdue > 0 && wsConnected && !throttle.hasPending()) placeholdersUpToNow(last, timeframe, now).forEach((kline) => throttle.deliverNow(kline));

      resync.runWhenWanted(refetchKlines);
      if (wsConnected && resync.isStreamSilentFor(silenceMs)) resync.run(refetchKlines);
    };

    const timer = setInterval(check, KLINE_WATCHDOG_TICK_MS);
    return () => clearInterval(timer);
  }, [enabled, timeframe, wsConnected, series, resync, throttle, refetchKlines]);

  useEffect(() => {
    if (enabled && wsConnected && !wasConnectedRef.current) resync.runNow(refetchKlines);
    wasConnectedRef.current = wsConnected;
  }, [enabled, wsConnected, resync, refetchKlines]);

  const liveKlines = appended.feed === feed ? appended.klines : NO_KLINES;

  useEffect(() => {
    const lastOfHistory = baseKlines?.at(-1);
    const firstLive = liveKlines[0];
    if (!lastOfHistory || !firstLive) return;
    const missesKlinesBetween = firstLive.openTime > getNextOpenTime(lastOfHistory.openTime, timeframe);
    if (missesKlinesBetween) resync.run(refetchKlines);
  }, [baseKlines, liveKlines, timeframe, resync, refetchKlines]);

  const displayKlines = useMemo(() => mergeKlines(baseKlines, liveKlines), [baseKlines, liveKlines]);

  return { displayKlines, klineSource: series };
};
