import { SecType, type Contract } from '@stoqey/ib';

export const createStockContract = (symbol: string): Contract => ({
  symbol: symbol.toUpperCase(),
  secType: SecType.STK,
  exchange: 'SMART',
  currency: 'USD',
});
