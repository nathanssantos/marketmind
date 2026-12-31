import type { ServerToClientEvents } from '@marketmind/types';

export type LiveStreamEvent = keyof ServerToClientEvents;

export interface LiveStreamPolicy {
  throttleMs: number;
  panMultiplier?: number;
  coalesce?: 'off' | 'shallow' | 'deep';
}

export const DEFAULT_PAN_MULTIPLIER = 4;

const LIVE_STREAM_POLICIES: Partial<Record<LiveStreamEvent, LiveStreamPolicy>> = {
  'bookTicker:update':         { throttleMs: 100, panMultiplier: DEFAULT_PAN_MULTIPLIER, coalesce: 'shallow' },
  'depth:update':              { throttleMs: 250, panMultiplier: DEFAULT_PAN_MULTIPLIER, coalesce: 'shallow' },
  'orderFlowMetrics:update':   { throttleMs: 200, panMultiplier: DEFAULT_PAN_MULTIPLIER, coalesce: 'shallow' },
  'liquidityHeatmap:bucket':   { throttleMs: 250, panMultiplier: DEFAULT_PAN_MULTIPLIER, coalesce: 'shallow' },
  'aggTrade:update':           { throttleMs: 100, panMultiplier: DEFAULT_PAN_MULTIPLIER, coalesce: 'shallow' },
  'autoTrading:log':           { throttleMs: 250, panMultiplier: DEFAULT_PAN_MULTIPLIER, coalesce: 'off' },
};

const DEFAULT_POLICY: LiveStreamPolicy = {
  throttleMs: 0,
  panMultiplier: 1,
  coalesce: 'off',
};

export const getPolicyFor = (event: LiveStreamEvent): LiveStreamPolicy => {
  return LIVE_STREAM_POLICIES[event] ?? DEFAULT_POLICY;
};
