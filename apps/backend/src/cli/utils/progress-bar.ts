import chalk from 'chalk';
import cliProgress, { type SingleBar } from 'cli-progress';

export const startProgressBar = (total: number, { label, counter }: { label: string; counter: string }): SingleBar => {
  const bar = new cliProgress.SingleBar({
    format: chalk.cyan(`${label} |`) + chalk.yellow('{bar}') + chalk.cyan(`| {percentage}% | ${counter} | ETA: {eta}s`),
    barCompleteChar: '\u2588',
    barIncompleteChar: '\u2591',
    hideCursor: true,
  });
  bar.start(total, 0);
  return bar;
};
