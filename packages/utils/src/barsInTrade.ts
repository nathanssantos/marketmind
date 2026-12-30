export interface CandleTimes {
  openTime: number;
  closeTime: number;
}

export interface CandleCount {
  barsInTrade: number;
  lastCountedOpenTime: number | null;
}

export interface CountCandlesHeldParams extends CandleCount {
  openedAt: number;
  closedCandles: CandleTimes[];
}

const candlesHeldUntilTheCloseOf = ({ openTime, closeTime }: CandleTimes, openedAt: number): number => {
  const intervalMs = closeTime + 1 - openTime;
  return 1 - Math.floor((openedAt - openTime) / intervalMs);
};

export const countCandlesHeld = ({ openedAt, closedCandles, ...counted }: CountCandlesHeldParams): CandleCount =>
  closedCandles.reduce<CandleCount>((count, candle) => {
    const alreadyCounted = count.lastCountedOpenTime !== null && candle.openTime <= count.lastCountedOpenTime;
    if (alreadyCounted || count.barsInTrade >= candlesHeldUntilTheCloseOf(candle, openedAt)) return count;

    return { barsInTrade: count.barsInTrade + 1, lastCountedOpenTime: candle.openTime };
  }, counted);
