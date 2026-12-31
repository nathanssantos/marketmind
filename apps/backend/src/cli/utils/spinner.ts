import chalk from 'chalk';
import ora, { type Ora } from 'ora';

export const startSpinner = (text: string): Ora => ora({ text: chalk.cyan(text), color: 'cyan' }).start();
