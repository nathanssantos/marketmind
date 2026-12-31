import type { USDMClient } from 'binance';
import { z } from 'zod';
import { badRequest } from '../../utils/trpc-errors';
import { assertKeyCanTrade, type KeyPermissionsClient } from './binance-key-permissions';

const BINANCE_FUTURES_ACCOUNT_REFUSALS = {
  ACCOUNT_CANNOT_TRADE:
    'Binance reports that this futures account cannot trade right now. Check the account status on Binance and try again.',
  HEDGE_MODE:
    'This futures account is in Hedge Mode and MarketMind works in One-way Mode only. On Binance Futures, open Preferences, set Position Mode to One-way Mode and try again.',
  MULTI_ASSETS_MODE:
    'This futures account is in Multi-Assets Mode and MarketMind works in Single-Asset Mode only. On Binance Futures, open Preferences, set Asset Mode to Single-Asset Mode and try again.',
  ACCOUNT_SETTINGS_NOT_REPORTED:
    'Binance returned an unexpected answer for the futures account settings, so the account could not be checked.',
} as const;

const REFUSAL_SEPARATOR = ' ';

const futuresAccountSettingsSchema = z.object({
  canTrade: z.boolean(),
  dualSidePosition: z.boolean(),
  multiAssetsMargin: z.boolean(),
});

export interface BinanceFuturesAccountClients {
  futures: Pick<USDMClient, 'getFuturesAccountConfig'>;
  liveKeyPermissions: KeyPermissionsClient | null;
}

const listAccountSettingRefusals = async (client: Pick<USDMClient, 'getFuturesAccountConfig'>): Promise<string[]> => {
  const settings = futuresAccountSettingsSchema.safeParse(await client.getFuturesAccountConfig());
  if (!settings.success) throw badRequest(BINANCE_FUTURES_ACCOUNT_REFUSALS.ACCOUNT_SETTINGS_NOT_REPORTED);

  const { canTrade, dualSidePosition, multiAssetsMargin } = settings.data;
  return [
    ...(canTrade ? [] : [BINANCE_FUTURES_ACCOUNT_REFUSALS.ACCOUNT_CANNOT_TRADE]),
    ...(dualSidePosition ? [BINANCE_FUTURES_ACCOUNT_REFUSALS.HEDGE_MODE] : []),
    ...(multiAssetsMargin ? [BINANCE_FUTURES_ACCOUNT_REFUSALS.MULTI_ASSETS_MODE] : []),
  ];
};

export const assertBinanceFuturesAccountIsSupported = async ({
  futures,
  liveKeyPermissions,
}: BinanceFuturesAccountClients): Promise<void> => {
  if (liveKeyPermissions) await assertKeyCanTrade(liveKeyPermissions, 'FUTURES');

  const refusals = await listAccountSettingRefusals(futures);
  if (refusals.length > 0) throw badRequest(refusals.join(REFUSAL_SEPARATOR));
};
