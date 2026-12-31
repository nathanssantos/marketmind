import { fmt, formatEta } from './output.js';

export interface TaskTracker {
  advance: (count?: number) => void;
  reached: (interval: number) => boolean;
  describe: () => string;
}

export const trackTasks = (total: number, alreadyCompleted = 0): TaskTracker => {
  const startedAt = Date.now();
  let completed = alreadyCompleted;

  return {
    advance: (count = 1) => {
      completed += count;
    },
    reached: (interval) => completed % interval === 0,
    describe: () => {
      const rate = completed / (Date.now() - startedAt);
      const eta = (total - completed) / rate;
      return `${completed}/${total} (${fmt((completed / total) * 100)}%) | ETA: ${formatEta(eta)}`;
    },
  };
};
