import { describe, expect, it } from 'vitest';
import type { TradeExecution } from '../../../db/schema';
import type { OpportunityCostConfig } from '../opportunity-cost-types';
import { checkStaleTrade } from '../stale-trade-check';

const config: OpportunityCostConfig = {
  opportunityCostEnabled: true,
  maxHoldingPeriodBars: 20,
  stalePriceThresholdPercent: 0.5,
  staleTradeAction: 'TIGHTEN_STOP',
  timeBasedStopTighteningEnabled: true,
  timeTightenAfterBars: 10,
  timeTightenPercentPerBar: 5,
};

const trade = (fields: Partial<TradeExecution>): TradeExecution =>
  ({
    id: 'trade-1',
    symbol: 'BTCUSDT',
    side: 'LONG',
    marketType: 'FUTURES',
    entryPrice: '50000',
    stopLoss: '48000',
    barsInTrade: 15,
    highestPriceSinceEntry: '56000',
    lowestPriceSinceEntry: '44000',
    setupType: null,
    ...fields,
  }) as TradeExecution;

describe('checkStaleTrade, tightening by time', () => {
  it('locks a share of the profit of a LONG for each candle past the limit', () => {
    expect(checkStaleTrade(trade({}), config, 52000)).toMatchObject({ recommendedAction: 'TIGHTEN', newStopLoss: 50500 });
  });

  it('mirrors the stop of a SHORT', () => {
    expect(checkStaleTrade(trade({ side: 'SHORT', stopLoss: '52000' }), config, 48000)).toMatchObject({ recommendedAction: 'TIGHTEN', newStopLoss: 49500 });
  });

  it('never locks more than 80% of the profit', () => {
    expect(checkStaleTrade(trade({ barsInTrade: 100 }), config, 55000).newStopLoss).toBe(54000);
  });

  it.each([
    ['LONG', '51000', 52000],
    ['SHORT', '49000', 48000],
  ] as const)('leaves the stop of a %s where it is when the new one would be worse', (side, stopLoss, price) => {
    const check = checkStaleTrade(trade({ side, stopLoss, barsInTrade: 11 }), config, price);

    expect(check.recommendedAction).toBe('NONE');
    expect(check.newStopLoss).toBeUndefined();
  });

  it('does not tighten a trade in loss', () => {
    expect(checkStaleTrade(trade({}), config, 49000).recommendedAction).toBe('NONE');
  });

  it('puts the stop of a robot trade past the fees', () => {
    const byHand = checkStaleTrade(trade({ barsInTrade: 10 }), config, 52000).newStopLoss;
    const byTheRobot = checkStaleTrade(trade({ barsInTrade: 10, setupType: 'breakout-retest' }), config, 52000).newStopLoss;

    expect(byHand).toBe(50000);
    expect(byTheRobot).toBeGreaterThan(50000);
  });
});
