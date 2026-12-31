import type { TFunction } from 'i18next';
import { isPositive } from './ticketOrder';

export interface TicketChecks {
  hasWallet: boolean;
  isLiveSpotOff: boolean;
  isSizeReady: boolean;
  notReadyReason: string | null;
  hasReferencePrice: boolean;
  quantity: number;
  referencePrice: number;
  sizePercentLabel: number;
  stepSize: number;
  minNotional: number;
  baseAsset: string;
  quoteCurrency: string;
  reducesPosition: boolean;
  hasNothingToSell: boolean;
  isNotShortable: boolean;
  isMarketClosed: boolean;
  isStopLossInvalid: boolean;
  isTakeProfitInvalid: boolean;
}

const quantityProblem = (checks: TicketChecks, t: TFunction): string | null => {
  const { quantity, referencePrice, stepSize, minNotional, baseAsset, quoteCurrency, sizePercentLabel, reducesPosition } = checks;
  if (!isPositive(quantity)) {
    return stepSize > 0
      ? t('chart.quickTrade.reason.sizeBelowStep', { percent: sizePercentLabel, step: stepSize, asset: baseAsset })
      : t('chart.quickTrade.invalidQuantityError');
  }
  if (!reducesPosition && minNotional > 0 && quantity * referencePrice < minNotional) {
    return t('chart.quickTrade.reason.belowMinNotional', { min: minNotional, currency: quoteCurrency });
  }
  return null;
};

const marketProblem = ({ hasNothingToSell, isNotShortable, isMarketClosed }: TicketChecks, t: TFunction): string | null => {
  if (hasNothingToSell) return t('trading.spot.nothingToSell');
  if (isNotShortable) return t('chart.quickTrade.reason.notShortable');
  if (isMarketClosed) return t('chart.quickTrade.reason.marketClosed');
  return null;
};

const protectionProblem = ({ isStopLossInvalid, isTakeProfitInvalid }: TicketChecks, t: TFunction): string | null => {
  if (isStopLossInvalid) return t('chart.quickTrade.slInvalid');
  if (isTakeProfitInvalid) return t('chart.quickTrade.tpInvalid');
  return null;
};

export const ticketBlockReason = (checks: TicketChecks, t: TFunction): string | null => {
  if (!checks.hasWallet) return t('trading.ticket.noWallet');
  if (checks.isLiveSpotOff) return t('trading.spot.liveOrdersOff');
  if (!checks.isSizeReady) return checks.notReadyReason ?? t('chart.quickTrade.invalidQuantityError');
  if (!checks.hasReferencePrice) return t('chart.quickTrade.noPriceError');
  return quantityProblem(checks, t) ?? marketProblem(checks, t) ?? protectionProblem(checks, t);
};
