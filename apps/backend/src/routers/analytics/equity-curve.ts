import type { Wallet } from '../../db/schema';
import { readEquitySteps } from '../../services/income-events';
import { twoDecimals } from './closed-trades';

interface RunningTotals {
  cumulativePnl: number;
  cumulativeFees: number;
  cumulativeFunding: number;
  cumulativeNetTransfers: number;
}

interface EquityPoint extends RunningTotals {
  timestamp: string;
  balance: number;
  pnl: number;
}

const TOTAL_OF_INCOME_TYPE = new Map<string, keyof RunningTotals>([
  ['REALIZED_PNL', 'cumulativePnl'],
  ['COMMISSION', 'cumulativeFees'],
  ['FUNDING_FEE', 'cumulativeFunding'],
  ['TRANSFER', 'cumulativeNetTransfers'],
]);

export const readEquityCurve = async (wallet: Wallet): Promise<EquityPoint[]> => {
  const totals: RunningTotals = { cumulativePnl: 0, cumulativeFees: 0, cumulativeFunding: 0, cumulativeNetTransfers: 0 };
  let balance = parseFloat(wallet.initialBalance ?? '0');
  const steps = await readEquitySteps(wallet);

  const start: EquityPoint = { timestamp: wallet.createdAt.toISOString(), balance, pnl: 0, ...totals };
  const points = steps.map(({ delta, incomeType, time }): EquityPoint => {
    balance += delta;
    const total = TOTAL_OF_INCOME_TYPE.get(incomeType);
    if (total) totals[total] += delta;
    return {
      timestamp: new Date(time).toISOString(),
      balance: twoDecimals(balance),
      pnl: twoDecimals(delta),
      cumulativePnl: twoDecimals(totals.cumulativePnl),
      cumulativeFees: twoDecimals(totals.cumulativeFees),
      cumulativeFunding: twoDecimals(totals.cumulativeFunding),
      cumulativeNetTransfers: twoDecimals(totals.cumulativeNetTransfers),
    };
  });
  return [start, ...points];
};
