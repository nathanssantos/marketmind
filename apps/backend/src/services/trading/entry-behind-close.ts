import { conflict } from '../../utils/trpc-errors';
import { isPassedByAClose } from '../executions/write-op-mutex';

const CLOSED_WHILE_THE_ORDER_WAITED = 'This position was closed while the order was waiting, so the order was not sent.';

interface EntryRequest {
  walletId: string;
  symbol: string;
  turn: number;
}

export const refuseEntryPassedByAClose = (entry: EntryRequest): void => {
  if (isPassedByAClose(entry)) throw conflict(CLOSED_WHILE_THE_ORDER_WAITED);
};
