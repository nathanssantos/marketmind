export interface PerfSection {
  name: string;
  lastMs: number;
  avgMs: number;
}

export interface RateStat {
  name: string;
  ratePerSec: number;
  total: number;
}

export interface SocketDispatchStat {
  event: string;
  ratePerSec: number;
  total: number;
  handlersPerSec: number;
}

export interface LiveStreamStat {
  event: string;
  flushedPerSec: number;
  receivedPerSec: number;
  totalFlushed: number;
  totalReceived: number;
}

export interface LongSectionEntry {
  name: string;
  ms: number;
  ts: number;
}

export interface DialogMountStat {
  name: string;
  opens: number;
  lastMs: number;
  avgMs: number;
  maxMs: number;
}

export interface PerfSnapshot {
  enabled: boolean;
  fps: number;
  lastFrameMs: number;
  droppedFrames: number;
  sections: PerfSection[];
  longSections: LongSectionEntry[];
  componentRenders: RateStat[];
  storeWakes: RateStat[];
  socketDispatches: SocketDispatchStat[];
  liveStreams: LiveStreamStat[];
  dialogMounts: DialogMountStat[];
}

export const EMPTY_PERF_SNAPSHOT: PerfSnapshot = {
  enabled: false,
  fps: 0,
  lastFrameMs: 0,
  droppedFrames: 0,
  sections: [],
  longSections: [],
  componentRenders: [],
  storeWakes: [],
  socketDispatches: [],
  liveStreams: [],
  dialogMounts: [],
};
