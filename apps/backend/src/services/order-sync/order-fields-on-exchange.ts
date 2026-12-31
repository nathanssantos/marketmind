interface OrderOnExchange {
  status?: string;
  avgPrice?: string | number;
  executedQty?: string | number;
  updateTime?: string | number;
}

export interface OrderFields {
  status: string;
  avgPrice: string;
  executedQty: string;
  lastChangedAt: number;
}

export const readOrderFields = ({ status, avgPrice, executedQty, updateTime }: OrderOnExchange): OrderFields => ({
  status: (status ?? '').toUpperCase(),
  avgPrice: String(avgPrice ?? '0'),
  executedQty: String(executedQty ?? '0'),
  lastChangedAt: Number(updateTime ?? 0),
});
