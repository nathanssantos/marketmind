import type { CSSProperties, ReactElement, ReactNode } from 'react';
import { useSyncExternalStore } from 'react';
import { perfMonitor } from '@renderer/utils/canvas/perfMonitor';
import { EMPTY_PERF_SNAPSHOT, type LiveStreamStat, type PerfSnapshot } from '@renderer/utils/canvas/perfSnapshot';
import { usePanActivityStore } from '@renderer/store/panActivityStore';

const COLORS = {
  GOOD: '#4ade80',
  FAIR: '#facc15',
  POOR: '#f87171',
  WARNING: '#fbbf24',
  LABEL: '#9ca3af',
  SECONDARY: '#6b7280',
} as const;

const GOOD_FPS = 55;
const FAIR_FPS = 30;
const GOOD_FRAME_MS = 16.7;
const FAIR_FRAME_MS = 33;
const WHOLE_MS_FROM = 10;
const LONG_SECTIONS_SHOWN = 3;
const TIMED_ROWS_SHOWN = 8;
const RATE_ROWS_SHOWN = 6;

const ROW_STYLE: CSSProperties = { display: 'flex', justifyContent: 'space-between' };
const GROUP_TITLE_STYLE: CSSProperties = { color: COLORS.LABEL, marginTop: 6, marginBottom: 2 };

const subscribe = (cb: () => void): (() => void) => perfMonitor.subscribe(cb);
const getSnapshot = (): PerfSnapshot => perfMonitor.getSnapshot();

const formatMs = (ms: number): string => (ms >= WHOLE_MS_FROM ? ms.toFixed(0) : ms.toFixed(2));

const fpsColorOf = (fps: number): string => {
  if (fps >= GOOD_FPS) return COLORS.GOOD;
  return fps >= FAIR_FPS ? COLORS.FAIR : COLORS.POOR;
};

const frameColorOf = (frameMs: number): string => {
  if (frameMs <= GOOD_FRAME_MS) return COLORS.GOOD;
  return frameMs <= FAIR_FRAME_MS ? COLORS.FAIR : COLORS.POOR;
};

const droppedUpdatesPercentOf = ({ receivedPerSec, flushedPerSec }: LiveStreamStat): string => {
  const flushedRatio = receivedPerSec > 0 ? flushedPerSec / receivedPerSec : 0;
  return ((1 - flushedRatio) * 100).toFixed(0);
};

interface StatGroupProps<Stat> {
  readonly title: string;
  readonly stats: readonly Stat[];
  readonly limit: number;
  readonly labelOf: (stat: Stat) => string;
  readonly children: (stat: Stat) => ReactNode;
}

const StatGroup = <Stat,>({ title, stats, limit, labelOf, children }: StatGroupProps<Stat>): ReactElement | null => {
  if (stats.length === 0) return null;
  return (
    <>
      <div style={GROUP_TITLE_STYLE}>{title}</div>
      {stats.slice(0, limit).map((stat) => (
        <div key={labelOf(stat)} style={ROW_STYLE}>
          <span>{labelOf(stat)}</span>
          <span>{children(stat)}</span>
        </div>
      ))}
    </>
  );
};

const SecondaryText = ({ children }: { readonly children: ReactNode }): ReactElement => (
  <span style={{ color: COLORS.SECONDARY }}>{children}</span>
);

const PanBadge = (): ReactElement => (
  <span
    style={{
      marginLeft: 6,
      padding: '0 5px',
      borderRadius: 3,
      background: COLORS.WARNING,
      color: '#000',
      fontSize: 9,
      fontWeight: 700,
      letterSpacing: 0.5,
    }}
  >
    PAN
  </span>
);

const LongSections = ({ sections }: { readonly sections: PerfSnapshot['longSections'] }): ReactElement | null => {
  if (sections.length === 0) return null;
  return (
    <>
      <div style={GROUP_TITLE_STYLE}>long sections ({sections.length})</div>
      {sections.slice(-LONG_SECTIONS_SHOWN).map((section, idx) => (
        <div key={`${section.name}-${section.ts}-${idx}`} style={{ ...ROW_STYLE, color: COLORS.WARNING }}>
          <span>{section.name}</span>
          <span>{formatMs(section.ms)} ms</span>
        </div>
      ))}
    </>
  );
};

export const ChartPerfOverlay = (): ReactElement | null => {
  const snap = useSyncExternalStore(subscribe, getSnapshot, () => EMPTY_PERF_SNAPSHOT);
  const isPanning = usePanActivityStore((s) => s.isPanning);
  if (!snap.enabled) return null;

  return (
    <div
      style={{
        position: 'absolute',
        top: 8,
        right: 8,
        padding: '8px 10px',
        background: 'rgba(0,0,0,0.78)',
        color: '#e5e7eb',
        fontFamily: 'ui-monospace, Menlo, monospace',
        fontSize: 11,
        lineHeight: 1.35,
        borderRadius: 6,
        zIndex: 1000,
        minWidth: 220,
        pointerEvents: 'none',
        border: '1px solid rgba(255,255,255,0.08)',
      }}
    >
      <div style={{ ...ROW_STYLE, marginBottom: 4 }}>
        <span style={{ color: COLORS.LABEL }}>
          chart.perf
          {isPanning && <PanBadge />}
        </span>
        <span style={{ color: fpsColorOf(snap.fps), fontWeight: 600 }}>{snap.fps} fps</span>
      </div>
      <div style={ROW_STYLE}>
        <span style={{ color: COLORS.LABEL }}>last frame</span>
        <span style={{ color: frameColorOf(snap.lastFrameMs) }}>{formatMs(snap.lastFrameMs)} ms</span>
      </div>
      {snap.droppedFrames > 0 && (
        <div style={ROW_STYLE}>
          <span style={{ color: COLORS.LABEL }}>dropped</span>
          <span style={{ color: COLORS.POOR }}>{snap.droppedFrames}</span>
        </div>
      )}
      <LongSections sections={snap.longSections} />
      <StatGroup title="sections (ms)" stats={snap.sections} limit={TIMED_ROWS_SHOWN} labelOf={(s) => s.name}>
        {(s) => <>{formatMs(s.lastMs)} <SecondaryText>/ {formatMs(s.avgMs)}</SecondaryText></>}
      </StatGroup>
      <StatGroup title="renders/s" stats={snap.componentRenders} limit={TIMED_ROWS_SHOWN} labelOf={(s) => s.name}>
        {(s) => <>{s.ratePerSec.toFixed(1)} <SecondaryText>({s.total})</SecondaryText></>}
      </StatGroup>
      <StatGroup title="store wakes/s" stats={snap.storeWakes} limit={RATE_ROWS_SHOWN} labelOf={(s) => s.name}>
        {(s) => <>{s.ratePerSec.toFixed(1)} <SecondaryText>({s.total})</SecondaryText></>}
      </StatGroup>
      <StatGroup title="socket handlers/s" stats={snap.socketDispatches} limit={RATE_ROWS_SHOWN} labelOf={(s) => s.event}>
        {(s) => <>{s.handlersPerSec.toFixed(1)} <SecondaryText>({s.total})</SecondaryText></>}
      </StatGroup>
      <StatGroup title="live streams (recv/flush per s)" stats={snap.liveStreams} limit={RATE_ROWS_SHOWN} labelOf={(s) => s.event}>
        {(s) => (
          <>
            {s.receivedPerSec.toFixed(1)}
            <SecondaryText>→</SecondaryText>
            {s.flushedPerSec.toFixed(1)}
            <span style={{ color: COLORS.GOOD }}> -{droppedUpdatesPercentOf(s)}%</span>
          </>
        )}
      </StatGroup>
      <StatGroup title="dialog mount (last/avg/max ms)" stats={snap.dialogMounts} limit={RATE_ROWS_SHOWN} labelOf={(s) => s.name}>
        {(s) => (
          <>
            {formatMs(s.lastMs)} <SecondaryText>/ {formatMs(s.avgMs)} / {formatMs(s.maxMs)} ({s.opens})</SecondaryText>
          </>
        )}
      </StatGroup>
    </div>
  );
};
