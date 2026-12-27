import { toaster } from './toaster';

const NOTICE_KINDS = ['entry-protection', 'liquidation', 'stop-refused', 'target-refused'] as const;

type NoticeKind = (typeof NOTICE_KINDS)[number];

interface PositionNotice {
  kind: NoticeKind;
  positionId: string | undefined;
  title: string;
  description: string;
  symbol?: string;
}

const linesByNotice = new Map<string, string[]>();

const noticeId = (kind: NoticeKind, positionId: string): string => `${kind}:${positionId}`;

const showUntilClosed = ({ title, description, symbol }: PositionNotice, id?: string): void => {
  toaster.create({
    ...(id ? { id } : {}),
    type: 'error',
    title,
    description,
    duration: Infinity,
    meta: { symbol },
  });
};

const showInFront = (notice: PositionNotice, id: string): void => {
  if (toaster.isVisible(id)) toaster.remove(id);
  showUntilClosed(notice, id);
};

export const showLatestForPosition = (notice: PositionNotice): void => {
  if (!notice.positionId) return showUntilClosed(notice);
  showInFront(notice, noticeId(notice.kind, notice.positionId));
};

export const addLineForPosition = (notice: PositionNotice): void => {
  if (!notice.positionId) return showUntilClosed(notice);
  const id = noticeId(notice.kind, notice.positionId);
  const linesOnScreen = toaster.isVisible(id) ? (linesByNotice.get(id) ?? []) : [];
  if (linesOnScreen.includes(notice.description)) return;
  const lines = [...linesOnScreen, notice.description];
  linesByNotice.set(id, lines);
  showInFront({ ...notice, description: lines.join('\n') }, id);
};

export const removeNoticesOfPosition = (positionId: string): void => {
  for (const id of NOTICE_KINDS.map((kind) => noticeId(kind, positionId))) {
    linesByNotice.delete(id);
    if (toaster.isVisible(id)) toaster.dismiss(id);
  }
};
