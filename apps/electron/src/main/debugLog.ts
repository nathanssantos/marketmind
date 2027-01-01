export const DEBUG_STARTUP = process.env['DEBUG_STARTUP'] === 'true';

export const debugLog = (...args: unknown[]): void => {
  if (DEBUG_STARTUP) console.log(...args);
};
