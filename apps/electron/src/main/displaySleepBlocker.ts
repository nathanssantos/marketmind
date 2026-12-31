import * as electron from 'electron';
import { debugLog } from './debugLog';

const { powerSaveBlocker } = electron;

let blockerId: number | null = null;

export const startDisplaySleepBlocker = (): void => {
  if (blockerId !== null) return;
  blockerId = powerSaveBlocker.start('prevent-display-sleep');
  debugLog('[Main] PowerSaveBlocker started with id:', blockerId);
};

export const stopDisplaySleepBlocker = (): void => {
  if (blockerId === null) return;
  powerSaveBlocker.stop(blockerId);
  debugLog('[Main] PowerSaveBlocker stopped');
  blockerId = null;
};
