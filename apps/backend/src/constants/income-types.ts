export const INCOME_TYPES = [
  'REALIZED_PNL',
  'COMMISSION',
  'FUNDING_FEE',
  'TRANSFER',
  'INSURANCE_CLEAR',
  'WELCOME_BONUS',
  'REFERRAL_KICKBACK',
  'COMMISSION_REBATE',
  'API_REBATE',
  'CONTEST_REWARD',
  'CROSS_COLLATERAL_TRANSFER',
  'OPTIONS_PREMIUM_FEE',
  'OPTIONS_SETTLE_PROFIT',
  'INTERNAL_TRANSFER',
  'AUTO_EXCHANGE',
  'DELIVERED_SETTELMENT',
  'COIN_SWAP_DEPOSIT',
  'COIN_SWAP_WITHDRAW',
  'PAPER_SYNTH',
] as const;

export type IncomeType = (typeof INCOME_TYPES)[number];

export const PNL_CONTRIBUTING_TYPES = ['REALIZED_PNL', 'COMMISSION', 'FUNDING_FEE'] as const;


const INCOME_SOURCES = ['binance', 'paper', 'manual'] as const;

export type IncomeSource = (typeof INCOME_SOURCES)[number];


const TRANSFER_REASONS = [
  'DEPOSIT',
  'WITHDRAW',
  'TRANSFER',
  'INTERNAL_TRANSFER',
  'ADMIN_DEPOSIT',
  'ADMIN_WITHDRAW',
] as const;

export type TransferReason = (typeof TRANSFER_REASONS)[number];

const TRANSFER_REASON_SET: ReadonlySet<string> = new Set(TRANSFER_REASONS);

export const isTransferReason = (reason: string): reason is TransferReason =>
  TRANSFER_REASON_SET.has(reason);
