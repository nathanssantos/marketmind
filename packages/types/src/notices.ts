export const NOTICE_PARAMS = {
  entryNotSaved: ['symbol', 'quantity'],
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
  targetNotMoved: ['symbol', 'from', 'to', 'reason'],
  stopNotConfirmed: ['symbol'],
  targetNotConfirmed: ['symbol'],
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
  positionReversed: ['symbol', 'side'],
  stopNoLongerOnExchange: ['symbol', 'price'],
  targetNoLongerOnExchange: ['symbol', 'price'],
  targetNotPlaced: ['symbol', 'side', 'reason'],
  positionUnprotected: ['symbol', 'side', 'reason'],
  entryClosedWithoutStop: ['symbol', 'side', 'exitPrice', 'reason'],
  entryClosedWithoutStopNoPrice: ['symbol', 'side', 'reason'],
  stopRejected: ['symbol', 'side', 'reason'],
  targetRejected: ['symbol', 'side', 'reason'],
  stopRejectedWithoutReason: ['symbol', 'side'],
  targetRejectedWithoutReason: ['symbol', 'side'],
  conditionalOrderRejected: ['symbol', 'orderId', 'reason'],
  entryRejected: ['symbol', 'side'],
  entryExpired: ['symbol', 'side'],
} as const;

export type NoticeKey = keyof typeof NOTICE_PARAMS;

type NoticeParams = {
  [Key in NoticeKey]: Record<(typeof NOTICE_PARAMS)[Key][number], string>;
};

export type NoticeTranslation = {
  [Key in NoticeKey]: { key: Key; params: NoticeParams[Key] };
}[NoticeKey];
