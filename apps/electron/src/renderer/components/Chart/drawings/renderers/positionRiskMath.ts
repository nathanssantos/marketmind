export interface PositionRiskInput {
  entryPrice: number;
  stopLossPrice: number;
  sizePercent: number;
  balance: number;
  leverage: number;
  takerRate: number;
}

export interface PositionRiskResult {
  exposurePercent: number;
}

export const computePositionRisk = ({
  entryPrice,
  stopLossPrice,
  sizePercent,
  balance,
  leverage,
  takerRate,
}: PositionRiskInput): PositionRiskResult => {
  if (
    !Number.isFinite(entryPrice) || entryPrice <= 0
    || !Number.isFinite(stopLossPrice) || stopLossPrice <= 0
    || !Number.isFinite(sizePercent) || sizePercent <= 0
    || !Number.isFinite(balance) || balance <= 0
    || !Number.isFinite(leverage) || leverage <= 0
  ) {
    return { exposurePercent: NaN };
  }

  const notional = balance * (sizePercent / 100) * leverage;
  const quantity = notional / entryPrice;
  const slLoss = Math.abs(entryPrice - stopLossPrice) * quantity;
  const fees = (notional + (stopLossPrice * quantity)) * takerRate;
  const exposurePercent = ((slLoss + fees) / balance) * 100;
  return { exposurePercent };
};
