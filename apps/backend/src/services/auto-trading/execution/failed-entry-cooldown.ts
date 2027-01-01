import type { TradingSetup } from '@marketmind/types';
import { serializeError } from '../../../utils/errors';
import { cooldownService } from '../cooldown';
import { logger } from '../../../logging/logger';
import type { CooldownSettings } from '../profile-applicator';
import type { ActiveWatcher } from '../types';

export interface FailedEntry {
  watcher: ActiveWatcher;
  setup: TradingSetup;
  executionId: string;
  config: CooldownSettings;
}

export const coolDownFailedEntry = async ({ watcher, setup, executionId, config }: FailedEntry): Promise<void> => {
  const { walletId, symbol, interval } = watcher;
  try {
    await cooldownService.setCooldown({ strategyId: setup.type, symbol, interval, walletId, executionId, cooldownMinutes: config.cooldownMinutes ?? undefined, reason: 'Entry failed' });
  } catch (error) {
    logger.error({ walletId, symbol, interval, setupType: setup.type, error: serializeError(error) }, '[OrderExecutor] Failed to cool down after a failed entry');
  }
};
