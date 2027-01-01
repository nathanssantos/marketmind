import chalk from 'chalk';

export const printTitle = (title: string): void => {
  console.log(chalk.cyan.bold(title));
  console.log('');
};

export const printLines = (title: string, lines: string[]): void => {
  console.log(chalk.white.bold(title));
  for (const line of lines) console.log(chalk.gray(line));
  console.log('');
};

export const firstMet = <Choice>(choices: [isMet: boolean, choice: Choice][], fallback: Choice): Choice =>
  choices.find(([isMet]) => isMet)?.[1] ?? fallback;
