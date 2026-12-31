import type { BacktestLogger } from './logger';
import { ValidationError } from './validators';

export const exitWithFailure = (
  error: unknown,
  { action, logger, verbose }: { action: string; logger: BacktestLogger; verbose: boolean },
): void => {
  if (!(error instanceof Error)) return;
  if (error instanceof ValidationError) {
    logger.error(`Validation failed: ${error.message}`);
  } else {
    logger.error(`${action} failed: ${error.message}`);
    if (verbose) console.error(error.stack);
  }
  process.exit(1);
};
