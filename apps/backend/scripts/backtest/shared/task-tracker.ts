import { fmt, formatEta } from './output.js';

export interface TaskTracker {
  advance: (count?: number) => void;
  skip: (count?: number) => void;
  reached: (interval: number) => boolean;
  describe: () => string;
}

export const trackTasks = (total: number): TaskTracker => {
  const startedAt = Date.now();
  let run = 0;
  let skipped = 0;

  return {
    advance: (count = 1) => {
      run += count;
    },
    skip: (count = 1) => {
      skipped += count;
    },
    reached: (interval) => (run + skipped) % interval === 0,
    describe: () => {
      const completed = run + skipped;
      const eta = ((total - completed) * (Date.now() - startedAt)) / run;
      return `${completed}/${total} (${fmt((completed / total) * 100)}%) | ETA: ${formatEta(eta)}`;
    },
  };
};
