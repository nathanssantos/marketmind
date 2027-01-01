import { logger, serializeError } from '../../logging/logger';

const RECORDS_LIMIT_MS = 2_000;

interface RecordStep<Result> {
  walletId: string;
  step: string;
  run: (signal: AbortSignal) => Promise<Result>;
}

export const withinRecordsLimit = async <Result>(run: (signal: AbortSignal) => Promise<Result>): Promise<Result> => {
  const controller = new AbortController();
  let limit: NodeJS.Timeout | undefined;
  const ranOut = new Promise<never>((_resolve, reject) => {
    limit = setTimeout(() => {
      const error = new Error(`The database did not answer within ${RECORDS_LIMIT_MS / 1_000} s`);
      controller.abort(error);
      reject(error);
    }, RECORDS_LIMIT_MS);
  });
  try {
    return await Promise.race([run(controller.signal), ranOut]);
  } finally {
    clearTimeout(limit);
  }
};

export const continueWhenRecordsFail = async <Result>({ walletId, step, run }: RecordStep<Result>): Promise<Result | null> => {
  try {
    return await withinRecordsLimit(run);
  } catch (error) {
    logger.error({ walletId, step, error: serializeError(error) }, '[EmergencyStop] The app records failed, the stop goes on with what the exchange says');
    return null;
  }
};
