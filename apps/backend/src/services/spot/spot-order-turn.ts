import { logger, serializeError } from '../../logging/logger';
import { withWriteLock } from '../executions/write-op-mutex';
import { confirmSpotOrdersOrLeaveThem } from './confirm-spot-orders';
import { settleSpotOrderInTurn, type SettledSpotOrder, type SpotOrderLookup } from './settle-spot-order';
import { keepSpotProtectionInStepInTurn } from './spot-protection';
import type { SpotMarket } from './spot-trade-row';

export const followWithProtection = async ({ wallet, symbol }: SpotMarket): Promise<void> => {
  try {
    await keepSpotProtectionInStepInTurn({ wallet, symbol });
  } catch (error) {
    logger.error({ walletId: wallet.id, symbol, error: serializeError(error) }, '[SpotProtection] The stop and target were not checked, the next pass tries again');
  }
};

export const settleSpotOrder = (lookup: SpotOrderLookup): Promise<SettledSpotOrder | null> =>
  withWriteLock(lookup.wallet.id, lookup.symbol, async () => {
    await confirmSpotOrdersOrLeaveThem(lookup);
    const settled = await settleSpotOrderInTurn(lookup);
    if (settled) await followWithProtection(lookup);
    return settled;
  });
