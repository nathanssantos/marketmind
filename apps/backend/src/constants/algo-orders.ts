export const ALGO_ORDER_DEFAULTS = {
  workingType: 'MARK_PRICE',
  priceProtect: true,
} as const satisfies {
  workingType: 'MARK_PRICE' | 'CONTRACT_PRICE';
  priceProtect: boolean;
};

export const DEAD_ALGO_ORDER_STATUSES: ReadonlySet<string> = new Set(['CANCELED', 'REJECTED', 'EXPIRED']);

export const PROTECTION_MARGIN_RETRY_DELAY_MS = 500;
