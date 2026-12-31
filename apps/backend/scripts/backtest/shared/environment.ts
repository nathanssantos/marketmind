import { config as loadEnvironmentFile } from 'dotenv';
import { fileURLToPath } from 'url';

loadEnvironmentFile({ path: fileURLToPath(new URL('../../../.env', import.meta.url)) });

process.env['LOG_LEVEL'] = 'silent';
process.env['NODE_ENV'] = 'production';

const originalConsoleLog = console.log;
export const originalConsoleError = console.error;

const ignore = (): void => {};

console.log = ignore;
console.info = ignore;
console.warn = ignore;
console.error = ignore;
console.debug = ignore;

export const withConsoleLog = async <Result>(run: () => Promise<Result>): Promise<Result> => {
  console.log = originalConsoleLog;
  const result = await run();
  console.log = ignore;
  return result;
};
