import type { EmergencyStopProblem } from '@marketmind/types';

export const describeEmergencyStopProblem = (problem: EmergencyStopProblem): string => {
  const { code, params } = problem;
  if (code === 'automationNotStopped') return `Auto-trading could not be fully turned off, so it may open new positions: ${params.reason}`;
  if (code === 'positionNotClosed') return `${params.symbol} was not closed: ${params.reason}`;
  if (code === 'positionPartlyClosed') return `Only ${params.executed} of ${params.quantity} ${params.symbol} was closed. The rest is still open on the exchange.`;
  if (code === 'closeNotConfirmed') return `The close of ${params.symbol} could not be confirmed. Check it on the exchange.`;
  if (code === 'orderNotCancelled') return `${params.symbol}: an open order could not be cancelled: ${params.reason}`;
  if (code === 'ordersNotReadable') return `The open orders could not be read, so some may still be on the exchange: ${params.reason}`;
  if (code === 'positionsNotReadable') return `The positions could not be read at the end, so one may still be open on the exchange: ${params.reason}`;
  if (code === 'entryStillInProgress') return `${params.symbol}: an automatic entry was still in progress when the stop ended, so it may still open a position. Check this symbol on the exchange.`;
  if (code === 'spotPositionsNotClosed') return 'Spot positions must be closed by hand on the exchange';
  if (code === 'exitPriceNotFound') return `${params.symbol}: the position is no longer on the exchange, but its exit price was not found. The trade stays open in the app until the next sync.`;
  return `${params.symbol}: an entry was cancelled, but the app could not confirm whether part of it executed. Check this symbol on the exchange.`;
};

export const withoutRepeatedProblems = (problems: EmergencyStopProblem[]): EmergencyStopProblem[] =>
  [...new Map(problems.map((problem) => [describeEmergencyStopProblem(problem), problem])).values()];
