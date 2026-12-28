import { type ExchangeOrder, recordOrder, type RecordOrderOptions } from './order-record';

export type FilledExitOrder = ExchangeOrder;

export const recordExitOrder = async (options: RecordOrderOptions): Promise<void> => recordOrder(options);
