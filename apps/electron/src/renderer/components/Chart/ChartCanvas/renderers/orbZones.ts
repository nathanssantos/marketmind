import { getKlineHigh, getKlineLow, TIME_MS, type Kline, type MarketEvent } from '@marketmind/types';
import { getSessionById } from '@shared/constants/marketSessions';
import { findKlineIndexByTime } from '../../klineIndexByTime';
import { buildSessionWindows, type SessionWindow } from './sessionWindows';

const PRICE_MERGE_RATIO = 0.0005;
const HASH_MULTIPLIER = 31;

const ORB_PALETTE = [
  '#3B82F6',
  '#6366F1',
  '#8B5CF6',
  '#A855F7',
  '#06B6D4',
  '#0EA5E9',
  '#F59E0B',
  '#EC4899',
] as const;

const hashSessionId = (sessionId: string): number => {
  let hash = 0;
  for (let i = 0; i < sessionId.length; i += 1) hash = (hash * HASH_MULTIPLIER + sessionId.charCodeAt(i)) >>> 0;
  return hash;
};

const orbColorForSession = (sessionId: string): string =>
  ORB_PALETTE[hashSessionId(sessionId) % ORB_PALETTE.length] ?? ORB_PALETTE[0];

export interface ORBZone {
  sessionId: string;
  high: number;
  low: number;
  mid: number;
  orbEndTimestamp: number;
  sessionCloseTimestamp: number;
  color: string;
  shortName: string;
}

export interface MergedORBZone {
  high: number;
  low: number;
  mid: number;
  orbEndTimestamp: number;
  sessionCloseTimestamp: number;
  color: string;
  names: string[];
}

const pricesMatch = (a: number, b: number): boolean =>
  Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) * PRICE_MERGE_RATIO;

const windowsOverlap = (a: MergedORBZone, b: ORBZone): boolean =>
  a.orbEndTimestamp <= b.sessionCloseTimestamp && b.orbEndTimestamp <= a.sessionCloseTimestamp;

export const mergeORBZones = (zones: ORBZone[]): MergedORBZone[] => {
  const merged: MergedORBZone[] = [];

  for (const zone of zones) {
    const target = merged.find(
      (m) => pricesMatch(m.high, zone.high) && pricesMatch(m.low, zone.low) && windowsOverlap(m, zone),
    );

    if (!target) {
      merged.push({
        high: zone.high,
        low: zone.low,
        mid: zone.mid,
        orbEndTimestamp: zone.orbEndTimestamp,
        sessionCloseTimestamp: zone.sessionCloseTimestamp,
        color: zone.color,
        names: [zone.shortName],
      });
      continue;
    }

    target.orbEndTimestamp = Math.min(target.orbEndTimestamp, zone.orbEndTimestamp);
    target.sessionCloseTimestamp = Math.max(target.sessionCloseTimestamp, zone.sessionCloseTimestamp);
    if (!target.names.includes(zone.shortName)) target.names.push(zone.shortName);
  }

  return merged;
};

export const firstIntervalMinutes = (klines: Kline[]): number => {
  const first = klines[0];
  const second = klines[1];
  return first && second ? (second.openTime - first.openTime) / TIME_MS.MINUTE : 0;
};

const priceRangeBetween = (klines: Kline[], fromTime: number, toTime: number): { high: number; low: number } | null => {
  let high = -Infinity;
  let low = Infinity;
  for (let index = findKlineIndexByTime(klines, fromTime); index < klines.length; index += 1) {
    const kline = klines[index];
    if (!kline || kline.openTime >= toTime) break;
    if (kline.openTime < fromTime) continue;
    high = Math.max(high, getKlineHigh(kline));
    low = Math.min(low, getKlineLow(kline));
  }
  return high === -Infinity ? null : { high, low };
};

const zoneOf = ({ sessionId, openTimestamp, closeTimestamp }: SessionWindow, klines: Kline[], openingRangeMs: number): ORBZone | null => {
  const orbEndTimestamp = openTimestamp + openingRangeMs;
  const range = priceRangeBetween(klines, openTimestamp, orbEndTimestamp);
  if (!range) return null;
  return {
    ...range,
    sessionId,
    mid: (range.high + range.low) / 2,
    orbEndTimestamp,
    sessionCloseTimestamp: closeTimestamp,
    color: orbColorForSession(sessionId),
    shortName: getSessionById(sessionId)?.shortName ?? sessionId,
  };
};

const buildORBZones = (events: MarketEvent[], klines: Kline[], orbPeriodMinutes: number): ORBZone[] => {
  const openingRangeMs = Math.max(orbPeriodMinutes, firstIntervalMinutes(klines)) * TIME_MS.MINUTE;
  return buildSessionWindows(events).flatMap((sessionWindow) => zoneOf(sessionWindow, klines, openingRangeMs) ?? []);
};

interface KnownZones {
  events: MarketEvent[];
  orbPeriodMinutes: number;
  zones: MergedORBZone[];
}

const zonesByKlines = new WeakMap<Kline[], KnownZones>();

export const orbZonesOf = (events: MarketEvent[], klines: Kline[], orbPeriodMinutes: number): MergedORBZone[] => {
  const known = zonesByKlines.get(klines);
  if (known?.events === events && known.orbPeriodMinutes === orbPeriodMinutes) return known.zones;
  const zones = mergeORBZones(buildORBZones(events, klines, orbPeriodMinutes));
  zonesByKlines.set(klines, { events, orbPeriodMinutes, zones });
  return zones;
};
