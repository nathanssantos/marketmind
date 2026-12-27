export const NOTICE_PARAMS = {
  leftoverClosed: ['symbol', 'quantity'],
  leftoverNotClosed: ['symbol', 'quantity', 'reason'],
  oldStopStillOpen: ['symbol', 'orderId', 'price'],
  oldTargetStillOpen: ['symbol', 'orderId', 'price'],
  stopLeftAfterClose: ['symbol', 'orderId', 'price'],
  targetLeftAfterClose: ['symbol', 'orderId', 'price'],
  orderLeftAfterClose: ['symbol', 'orderId', 'price'],
  orderLeftAfterCloseUnpriced: ['symbol', 'orderId'],
  orderNotCancelled: ['symbol', 'orderId', 'price', 'reason'],
  orderNotCancelledUnpriced: ['symbol', 'orderId', 'reason'],
  oldStopNotCancelled: ['symbol', 'orderId', 'price', 'reason'],
  oldTargetNotCancelled: ['symbol', 'orderId', 'price', 'reason'],
  stopNotMoved: ['symbol', 'from', 'to', 'reason'],
  stopNotResized: ['symbol', 'covered', 'quantity', 'reason'],
  targetNotResized: ['symbol', 'covered', 'quantity', 'reason'],
  stopResizeFailed: ['symbol', 'quantity', 'reason'],
  targetResizeFailed: ['symbol', 'quantity', 'reason'],
  stopResizeGivenUp: ['symbol', 'quantity', 'reason'],
  targetResizeGivenUp: ['symbol', 'quantity', 'reason'],
  resizeNotRun: ['symbol'],
  trailingStopNotMoved: ['symbol', 'price', 'reason'],
  trailingStopWithoutStop: ['symbol'],
  positionAlreadyClosed: ['symbol'],
  stopNoLongerOnExchange: ['symbol', 'price'],
  targetNoLongerOnExchange: ['symbol', 'price'],
} as const;

export type NoticeKey = keyof typeof NOTICE_PARAMS;

export type NoticeParams = {
  [Key in NoticeKey]: Record<(typeof NOTICE_PARAMS)[Key][number], string>;
};

export type NoticeTranslation = {
  [Key in NoticeKey]: { key: Key; params: NoticeParams[Key] };
}[NoticeKey];
