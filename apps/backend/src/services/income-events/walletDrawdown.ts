import { TIME_MS } from '@marketmind/types';
import type { Wallet } from '../../db/schema';
import { getEquityCurvePoints } from './dailyAggregate';
import { computeDrawdown, EQUITY_CURVE_TYPES, type EquityStep } from './maxDrawdown';
import { listUnrecordedResults, toEquityPoints } from './unrecordedResults';

const CLOCK_MARGIN_MS = TIME_MS.DAY;

export const readEquitySteps = async (wallet: Wallet): Promise<EquityStep[]> => {
  const [recorded, unrecorded] = await Promise.all([
    getEquityCurvePoints({ walletId: wallet.id, userId: wallet.userId, from: wallet.createdAt, to: new Date(Date.now() + CLOCK_MARGIN_MS), types: EQUITY_CURVE_TYPES }),
    listUnrecordedResults(wallet),
  ]);
  return [...recorded, ...toEquityPoints(unrecorded)].sort((a, b) => a.time - b.time);
};

export const getWalletDrawdownPercent = async (wallet: Wallet): Promise<number> =>
  computeDrawdown(await readEquitySteps(wallet), Number(wallet.initialBalance ?? 0)).current;
