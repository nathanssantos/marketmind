import { TIME_MS } from '@marketmind/types';
import { cleanupExpiredTokensAndSessions } from './auth';
import { logger } from '../../logging/logger';

const CLEANUP_INTERVAL_MS = TIME_MS.HOUR;

export const startCleanupScheduler = (): NodeJS.Timeout => {
  const interval = setInterval(() => {
    void (async () => {
      try {
        await cleanupExpiredTokensAndSessions();
        logger.debug('Expired tokens and sessions cleaned up');
      } catch (err) {
        logger.error({ err }, 'Failed to cleanup expired tokens');
      }
    })();
  }, CLEANUP_INTERVAL_MS);

  interval.unref();
  return interval;
};
