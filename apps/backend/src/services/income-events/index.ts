export {
  insertIncomeEvent,
  insertIncomeEventsBatch,
  type InsertIncomeEventInput,
} from './insertIncomeEvent';

export {
  linkIncomeToExecution,
  type LinkIncomeToExecutionInput,
} from './matcher';

export {
  getDailyIncomeSum,
  getDailyIncomeBreakdown,
  getEquityCurvePoints,
  type DailyIncomeQuery,
  type DailyIncomeBucket,
  type EquityCurvePoint,
} from './dailyAggregate';

export {
  synthesizePaperClose,
  type SynthesizePaperCloseInput,
} from './synthesizePaperClose';

export { nextSyntheticTranId, isSyntheticTranId } from './syntheticTranId';

export {
  syncWalletIncome,
  syncAllWalletsIncome,
  runIncomeSyncOnce,
  startIncomeSync,
  stopIncomeSync,
  type WalletSyncResult,
  type SyncOptions,
  type StartIncomeSyncOptions,
} from './syncFromBinance';

export {
  emitPositionClose,
  type EmitPositionCloseInput,
} from './emitPositionClose';

export { computeDrawdown, computeMaxDrawdown, EQUITY_CURVE_TYPES } from './maxDrawdown';

export { listUnrecordedResults, toEquityPoints, totalOf, type UnrecordedResult } from './unrecordedResults';

export { getWalletDrawdownPercent, readEquitySteps } from './walletDrawdown';
