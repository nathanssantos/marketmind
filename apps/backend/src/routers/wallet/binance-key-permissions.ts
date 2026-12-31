import type { MarketType } from '@marketmind/types';
import type { MainClient } from 'binance';
import { z } from 'zod';
import { badRequest } from '../../utils/trpc-errors';

const TRADING_PERMISSION_OF: Record<MarketType, { report: z.ZodType<boolean>; refusal: string }> = {
  FUTURES: {
    report: z.object({ enableFutures: z.boolean() }).transform(({ enableFutures }) => enableFutures),
    refusal:
      'This API key is not allowed to trade futures. On Binance, open API Management, edit the key, turn on "Enable Futures" and try again.',
  },
  SPOT: {
    report: z.object({ enableSpotAndMarginTrading: z.boolean() }).transform(({ enableSpotAndMarginTrading }) => enableSpotAndMarginTrading),
    refusal:
      'This API key is not allowed to trade spot. On Binance, open API Management, edit the key, turn on "Enable Spot & Margin Trading" and try again.',
  },
};

const PERMISSIONS_NOT_REPORTED =
  'Binance returned an unexpected answer for the API key permissions, so the key could not be checked.';

export type KeyPermissionsClient = Pick<MainClient, 'getApiKeyPermissions'>;

export const assertKeyCanTrade = async (client: KeyPermissionsClient, marketType: MarketType): Promise<void> => {
  const { report, refusal } = TRADING_PERMISSION_OF[marketType];
  const canTrade = report.safeParse(await client.getApiKeyPermissions());
  if (!canTrade.success) throw badRequest(PERMISSIONS_NOT_REPORTED);
  if (!canTrade.data) throw badRequest(refusal);
};
