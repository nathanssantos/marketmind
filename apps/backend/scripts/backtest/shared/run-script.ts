import { originalConsoleError } from './environment.js';
import { formatElapsed, log } from './output.js';

export const runScript = async (main: () => Promise<void>): Promise<never> => {
  const startedAt = Date.now();
  try {
    await main();
    log(`\nTotal time: ${formatElapsed(Date.now() - startedAt)}`);
    process.exit(0);
  } catch (error) {
    originalConsoleError('Fatal error:', error);
    log('Fatal error:', error instanceof Error ? error.stack ?? error.message : error);
    process.exit(1);
  }
};
