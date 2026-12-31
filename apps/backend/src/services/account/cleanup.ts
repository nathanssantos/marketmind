import { cleanupExpiredTokensAndSessions } from './auth';
import { logger } from '../../logging/logger';

const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

export const startCleanupScheduler = () => {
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
