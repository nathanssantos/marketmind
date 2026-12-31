import type { Kline, TradingSetup } from '@marketmind/types';
import { PineStrategyRunner } from '../pine/PineStrategyRunner';
import type { PineRunOptions, PineStrategy } from '../pine/types';

export interface SetupDetectionConfig {
  setupCooldownPeriod?: number;
  minConfidence?: number;
  minRiskReward?: number;
  strategyParams?: Record<string, number | string | boolean>;
  primaryTimeframe?: string;
  secondaryKlines?: Record<string, Kline[]>;
}

export interface DetectedSetups {
  setups: TradingSetup[];
  exitSignalsMap: Map<string, (number | null)[]>;
}

const DEFAULT_SETUP_COOLDOWN = 10;
const DEFAULT_MIN_CONFIDENCE = 50;
const DEFAULT_MIN_RISK_REWARD = 1.0;

export class SetupDetectionService {
  private readonly cooldownCandles: number;
  private readonly runOptions: PineRunOptions;
  private readonly lastDetectionIndex = new Map<string, number>();
  private readonly pineStrategies = new Map<string, PineStrategy>();
  private readonly pineRunner = new PineStrategyRunner();

  constructor({ setupCooldownPeriod, minConfidence, minRiskReward, strategyParams, primaryTimeframe, secondaryKlines }: SetupDetectionConfig = {}) {
    this.cooldownCandles = setupCooldownPeriod ?? DEFAULT_SETUP_COOLDOWN;
    this.runOptions = {
      minConfidence: minConfidence ?? DEFAULT_MIN_CONFIDENCE,
      minRiskReward: minRiskReward ?? DEFAULT_MIN_RISK_REWARD,
      parameterOverrides: strategyParams,
      primaryTimeframe,
      secondaryKlines,
    };
  }

  loadPineStrategy(pineStrategy: PineStrategy): void {
    this.pineStrategies.set(pineStrategy.metadata.id, pineStrategy);
  }

  async detectSetupsInRange(klines: Kline[], startIndex: number, endIndex: number): Promise<TradingSetup[]> {
    const { setups } = await this.detectSetupsWithExitSignals(klines, startIndex, endIndex);
    return setups;
  }

  async detectSetupsWithExitSignals(klines: Kline[], startIndex: number, endIndex: number): Promise<DetectedSetups> {
    const setups: TradingSetup[] = [];
    const exitSignalsMap: DetectedSetups['exitSignalsMap'] = new Map();

    for (const [strategyId, pineStrategy] of this.pineStrategies) {
      const results = await this.pineRunner.detectSignals(pineStrategy, klines, this.runOptions);
      const exitSignals = results.find((result) => result.exitSignals)?.exitSignals;
      if (exitSignals) exitSignalsMap.set(strategyId, exitSignals);

      for (const { setup, triggerKlineIndex = -1 } of results) {
        if (!setup || triggerKlineIndex < startIndex || triggerKlineIndex > endIndex) continue;
        if (this.isCoolingDown(strategyId, triggerKlineIndex)) continue;
        setups.push(setup);
        this.lastDetectionIndex.set(strategyId, triggerKlineIndex);
      }
    }

    setups.sort((a, b) => b.confidence - a.confidence);
    return { setups, exitSignalsMap };
  }

  private isCoolingDown(strategyId: string, index: number): boolean {
    const lastIndex = this.lastDetectionIndex.get(strategyId);
    return this.cooldownCandles !== 0 && lastIndex !== undefined && index - lastIndex < this.cooldownCandles;
  }
}
