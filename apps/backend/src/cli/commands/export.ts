import chalk from 'chalk';
import { readFile } from 'fs/promises';
import path from 'path';
import { ResultManager, type SavedBacktestResult, type SavedResult } from '../../services/backtesting/ResultManager';
import { exitWithFailure } from '../utils/failure';
import { BacktestLogger, LogLevel } from '../utils/logger';
import { startSpinner } from '../utils/spinner';
import { validateFilePath, ValidationError } from '../utils/validators';

export interface ExportOptions {
  output?: string;
  verbose: boolean;
}

const PREVIEW_LINES = 10;

const isValidation = (result: SavedResult): result is SavedBacktestResult => result.type === 'validation';

const outputPathFor = (inputFile: string, requested: string | undefined): string => {
  if (requested) return requested;
  return path.join(path.dirname(inputFile), '../comparisons', `${path.basename(inputFile, '.json')}.csv`);
};

const printPreview = async (outputPath: string): Promise<void> => {
  console.log(chalk.cyan.bold('CSV PREVIEW:'));
  console.log(chalk.gray('(First few lines)'));
  console.log('');

  const lines = (await readFile(outputPath, 'utf-8')).split('\n');
  for (const line of lines.slice(0, PREVIEW_LINES)) console.log(chalk.gray(line));
  if (lines.length > PREVIEW_LINES) console.log(chalk.gray('...'));
  console.log('');
};

export const exportCommand = async (inputFile: string, { output, verbose }: ExportOptions): Promise<void> => {
  const logger = new BacktestLogger(verbose ? LogLevel.VERBOSE : LogLevel.INFO);

  try {
    if (!inputFile) throw new ValidationError('No input file specified. Usage: export <input-file> --output <output-file>');
    await validateFilePath(inputFile);

    logger.header('EXPORT TO CSV', { Input: inputFile });

    const loading = startSpinner('Loading result...');
    const resultManager = new ResultManager();
    const result = await resultManager.load(inputFile);
    loading.succeed(chalk.green('Result loaded'));

    const outputPath = outputPathFor(inputFile, output);
    const exporting = startSpinner('Exporting to CSV...');
    if (isValidation(result)) await resultManager.exportToCSV(result, outputPath);
    else await resultManager.exportOptimizationToCSV(result, outputPath);
    exporting.succeed(chalk.green(`Exported to: ${outputPath}`));
    console.log('');

    if (verbose) await printPreview(outputPath);
    logger.success('Export completed successfully');
  } catch (error) {
    exitWithFailure(error, { action: 'Export', logger, verbose });
  }
};
