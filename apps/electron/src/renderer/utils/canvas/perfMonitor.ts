import { EMPTY_PERF_SNAPSHOT } from './perfSnapshot';
import type {
  DialogMountStat,
  LiveStreamStat,
  LongSectionEntry,
  PerfSection,
  PerfSnapshot,
  RateStat,
  SocketDispatchStat,
} from './perfSnapshot';

const FLAG_KEY = 'chart.perf';
const SAMPLE_WINDOW_MS = 1000;
const DROPPED_FRAME_THRESHOLD_MS = 33;
const LONG_SECTION_THRESHOLD_MS = 20;
const LONG_SECTION_BUFFER_SIZE = 20;
const NOTIFY_INTERVAL_MS = 250;
const AVERAGE_SAMPLE_LIMIT = 120;
const AVERAGE_SAMPLES_KEPT = 60;

const readFlag = (): boolean => {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(FLAG_KEY) === '1';
  } catch {
    return false;
  }
};

interface SectionState {
  lastMs: number;
  sumMs: number;
  count: number;
}

interface SampleWindow {
  windowStart: number;
}

interface RateState extends SampleWindow {
  count: number;
  total: number;
}

interface SocketDispatchState extends RateState {
  handlerCount: number;
}

interface LiveStreamState extends SampleWindow {
  receivedCount: number;
  flushedCount: number;
  totalReceived: number;
  totalFlushed: number;
}

interface DialogMountState {
  opens: number;
  lastMs: number;
  sumMs: number;
  maxMs: number;
}

const isWindowOver = (state: SampleWindow, now: number): boolean => now - state.windowStart >= SAMPLE_WINDOW_MS;

const restartFinishedWindows = <State extends SampleWindow>(
  states: Map<string, State>,
  now: number,
  clearCounts: (state: State) => void,
): void => {
  for (const state of states.values()) {
    if (!isWindowOver(state, now)) continue;
    clearCounts(state);
    state.windowStart = now;
  }
};

const clearCount = (state: RateState): void => {
  state.count = 0;
};

const clearDispatchCounts = (state: SocketDispatchState): void => {
  state.count = 0;
  state.handlerCount = 0;
};

const clearStreamCounts = (state: LiveStreamState): void => {
  state.receivedCount = 0;
  state.flushedCount = 0;
};

const countOccurrence = (states: Map<string, RateState>, key: string): void => {
  const now = performance.now();
  const state = states.get(key) ?? { count: 0, total: 0, windowStart: now };
  state.count += 1;
  state.total += 1;
  if (isWindowOver(state, now)) {
    state.count = 1;
    state.windowStart = now;
  }
  states.set(key, state);
};

const ratePerSecond = (count: number, state: SampleWindow, now: number): number =>
  (count * 1000) / Math.max(1, now - state.windowStart);

const averageOf = (sum: number, count: number): number => (count > 0 ? sum / count : 0);

const sectionStatsOf = (states: Map<string, SectionState>): PerfSection[] =>
  Array.from(states, ([name, state]) => ({
    name,
    lastMs: state.lastMs,
    avgMs: averageOf(state.sumMs, state.count),
  })).sort((a, b) => b.lastMs - a.lastMs);

const rateStatsOf = (states: Map<string, RateState>, now: number): RateStat[] =>
  Array.from(states, ([name, state]) => ({
    name,
    ratePerSec: ratePerSecond(state.count, state, now),
    total: state.total,
  })).sort((a, b) => b.ratePerSec - a.ratePerSec);

const socketDispatchStatsOf = (states: Map<string, SocketDispatchState>, now: number): SocketDispatchStat[] =>
  Array.from(states, ([event, state]) => ({
    event,
    ratePerSec: ratePerSecond(state.count, state, now),
    total: state.total,
    handlersPerSec: ratePerSecond(state.handlerCount, state, now),
  })).sort((a, b) => b.handlersPerSec - a.handlersPerSec);

const liveStreamStatsOf = (states: Map<string, LiveStreamState>, now: number): LiveStreamStat[] =>
  Array.from(states, ([event, state]) => ({
    event,
    flushedPerSec: ratePerSecond(state.flushedCount, state, now),
    receivedPerSec: ratePerSecond(state.receivedCount, state, now),
    totalFlushed: state.totalFlushed,
    totalReceived: state.totalReceived,
  })).sort((a, b) => b.receivedPerSec - a.receivedPerSec);

const dialogMountStatsOf = (states: Map<string, DialogMountState>): DialogMountStat[] =>
  Array.from(states, ([name, state]) => ({
    name,
    opens: state.opens,
    lastMs: state.lastMs,
    avgMs: averageOf(state.sumMs, state.opens),
    maxMs: state.maxMs,
  })).sort((a, b) => b.maxMs - a.maxMs);

class PerfMonitor {
  private enabled: boolean = readFlag();
  private frameCount = 0;
  private fps = 0;
  private lastFpsUpdate = 0;
  private lastFrameMs = 0;
  private droppedFrames = 0;
  private sections = new Map<string, SectionState>();
  private longSections: LongSectionEntry[] = [];
  private longSectionsHead = 0;
  private componentRenders = new Map<string, RateState>();
  private storeWakes = new Map<string, RateState>();
  private socketDispatches = new Map<string, SocketDispatchState>();
  private liveStreams = new Map<string, LiveStreamState>();
  private dialogMounts = new Map<string, DialogMountState>();
  private dialogOpenedAt = new Map<string, number>();
  private subscribers = new Set<() => void>();
  private lastNotify = 0;
  private cachedSnapshot: PerfSnapshot = EMPTY_PERF_SNAPSHOT;
  private snapshotDirty = true;

  isEnabled(): boolean {
    return this.enabled;
  }

  refreshFlag(): void {
    this.enabled = readFlag();
    this.snapshotDirty = true;
    this.notifyAll();
  }

  beginFrame(): number {
    return this.enabled ? performance.now() : 0;
  }

  endFrame(startTs: number): void {
    if (!this.enabled) return;
    const now = performance.now();
    this.lastFrameMs = now - startTs;
    this.frameCount += 1;
    if (this.lastFrameMs > DROPPED_FRAME_THRESHOLD_MS) this.droppedFrames += 1;

    if (this.lastFpsUpdate === 0) this.lastFpsUpdate = now;
    const elapsed = now - this.lastFpsUpdate;
    if (elapsed >= SAMPLE_WINDOW_MS) {
      this.fps = Math.round((this.frameCount * 1000) / elapsed);
      this.frameCount = 0;
      this.lastFpsUpdate = now;
      restartFinishedWindows(this.componentRenders, now, clearCount);
      restartFinishedWindows(this.storeWakes, now, clearCount);
      restartFinishedWindows(this.socketDispatches, now, clearDispatchCounts);
      restartFinishedWindows(this.liveStreams, now, clearStreamCounts);
      this.snapshotDirty = true;
      this.maybeNotify(now);
    }
  }

  mark(): number {
    return this.enabled ? performance.now() : 0;
  }

  measure(section: string, startTs: number): void {
    if (!this.enabled) return;
    const now = performance.now();
    const dur = now - startTs;
    const state = this.sections.get(section) ?? { lastMs: 0, sumMs: 0, count: 0 };
    state.lastMs = dur;
    state.sumMs += dur;
    state.count += 1;
    if (state.count > AVERAGE_SAMPLE_LIMIT) {
      state.sumMs = state.sumMs * (AVERAGE_SAMPLES_KEPT / state.count);
      state.count = AVERAGE_SAMPLES_KEPT;
    }
    this.sections.set(section, state);
    if (dur > LONG_SECTION_THRESHOLD_MS) {
      const entry: LongSectionEntry = { name: section, ms: dur, ts: now };
      if (this.longSections.length < LONG_SECTION_BUFFER_SIZE) {
        this.longSections.push(entry);
      } else {
        this.longSections[this.longSectionsHead] = entry;
        this.longSectionsHead = (this.longSectionsHead + 1) % LONG_SECTION_BUFFER_SIZE;
      }
      this.snapshotDirty = true;
    }
  }

  recordComponentRender(componentName: string, instanceKey?: string): void {
    if (!this.enabled) return;
    countOccurrence(this.componentRenders, instanceKey ? `${componentName}#${instanceKey}` : componentName);
  }

  recordStoreWake(storeName: string, slice?: string): void {
    if (!this.enabled) return;
    countOccurrence(this.storeWakes, slice ? `${storeName}.${slice}` : storeName);
  }

  markDialogOpening(name: string): void {
    if (this.enabled && !this.dialogOpenedAt.has(name)) this.dialogOpenedAt.set(name, performance.now());
  }

  recordDialogOpened(name: string): void {
    const openedAt = this.dialogOpenedAt.get(name);
    if (openedAt !== undefined) this.recordDialogMount(name, performance.now() - openedAt);
  }

  forgetDialogOpening(name: string): void {
    this.dialogOpenedAt.delete(name);
  }

  recordDialogMount(name: string, mountMs: number): void {
    if (!this.enabled) return;
    const state = this.dialogMounts.get(name) ?? { opens: 0, lastMs: 0, sumMs: 0, maxMs: 0 };
    state.opens += 1;
    state.lastMs = mountMs;
    state.sumMs += mountMs;
    if (mountMs > state.maxMs) state.maxMs = mountMs;
    this.dialogMounts.set(name, state);
    this.snapshotDirty = true;
  }

  recordLiveStreamReceived(event: string): void {
    if (!this.enabled) return;
    const state = this.liveStreamStateOf(event);
    state.receivedCount += 1;
    state.totalReceived += 1;
  }

  recordLiveStreamFlushed(event: string): void {
    if (!this.enabled) return;
    const state = this.liveStreamStateOf(event);
    state.flushedCount += 1;
    state.totalFlushed += 1;
  }

  recordSocketDispatch(event: string, handlerCount: number): void {
    if (!this.enabled) return;
    const now = performance.now();
    const state = this.socketDispatches.get(event) ?? {
      count: 0,
      total: 0,
      handlerCount: 0,
      windowStart: now,
    };
    state.count += 1;
    state.total += 1;
    state.handlerCount += handlerCount;
    if (isWindowOver(state, now)) {
      state.count = 1;
      state.handlerCount = handlerCount;
      state.windowStart = now;
    }
    this.socketDispatches.set(event, state);
  }

  reset(): void {
    this.frameCount = 0;
    this.fps = 0;
    this.lastFpsUpdate = 0;
    this.lastFrameMs = 0;
    this.droppedFrames = 0;
    this.sections.clear();
    this.longSections = [];
    this.longSectionsHead = 0;
    this.componentRenders.clear();
    this.storeWakes.clear();
    this.socketDispatches.clear();
    this.dialogMounts.clear();
    this.dialogOpenedAt.clear();
    this.snapshotDirty = true;
    this.notifyAll();
  }

  getSnapshot(): PerfSnapshot {
    if (!this.snapshotDirty) return this.cachedSnapshot;

    const now = performance.now();
    this.cachedSnapshot = {
      enabled: this.enabled,
      fps: this.fps,
      lastFrameMs: this.lastFrameMs,
      droppedFrames: this.droppedFrames,
      sections: sectionStatsOf(this.sections),
      longSections: this.longSectionsOldestFirst(),
      componentRenders: rateStatsOf(this.componentRenders, now),
      storeWakes: rateStatsOf(this.storeWakes, now),
      socketDispatches: socketDispatchStatsOf(this.socketDispatches, now),
      liveStreams: liveStreamStatsOf(this.liveStreams, now),
      dialogMounts: dialogMountStatsOf(this.dialogMounts),
    };
    this.snapshotDirty = false;
    return this.cachedSnapshot;
  }

  subscribe(callback: () => void): () => void {
    this.subscribers.add(callback);
    return () => {
      this.subscribers.delete(callback);
    };
  }

  private longSectionsOldestFirst(): LongSectionEntry[] {
    return [...this.longSections.slice(this.longSectionsHead), ...this.longSections.slice(0, this.longSectionsHead)];
  }

  private liveStreamStateOf(event: string): LiveStreamState {
    const known = this.liveStreams.get(event);
    if (known) return known;
    const started: LiveStreamState = {
      receivedCount: 0, flushedCount: 0, totalReceived: 0, totalFlushed: 0, windowStart: performance.now(),
    };
    this.liveStreams.set(event, started);
    return started;
  }

  private maybeNotify(now: number): void {
    if (now - this.lastNotify < NOTIFY_INTERVAL_MS) return;
    this.lastNotify = now;
    this.notifyAll();
  }

  private notifyAll(): void {
    for (const cb of this.subscribers) cb();
  }
}

export const perfMonitor = new PerfMonitor();

declare global {
  interface Window {
    __mmPerf?: PerfMonitor;
  }
}

if (typeof window !== 'undefined') window.__mmPerf = perfMonitor;
