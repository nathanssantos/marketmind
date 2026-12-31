# 🎯 Strategy Optimization Workflow - MarketMind

## Objective

Systematically improve the performance of all strategies through parameter optimization, focusing on increasing the **Profit Factor** from 1.13-1.36 to 1.5-2.5 (industry benchmark).

## Identified Problem

After comparative analysis against benchmarks:
- ✅ Win Rates are correct (28-67% depending on strategy type)
- ❌ Profit Factors are low (1.13-1.36 vs expected 1.5-2.5)
- ❌ PnL is low/negative (-3.75% to +0.93%)

**Root cause:** R:R (Risk:Reward) parameters, targets, and stops are not optimized.

## Optimization Strategy

### 1️⃣ Phase 1: Full Optimization (3 Stages)

**Run:**
```bash
cd apps/backend
pnpm optimize:full
```

**What it does:**
- Stage 1: Sensitivity sweep (Fibonacci targets, entry progress, R:R ratios)
- Stage 2: Cross-product of the top Stage 1 combinations
- Stage 3: Trailing stop optimization on the best configs
- Supports SIGINT/SIGTERM (saves progress for resume)
- ETA display, kline gap warnings, per-symbol stats

**Output:** `apps/backend/output/production-optimization/` (summary.txt, optimal-config.json, CSVs)

### 2️⃣ Phase 2: Apply Optimized Parameters

Read `optimal-config.json` and set the values by hand: the trading profile of the watcher for the robot, or the `input.*` defaults of the `.pine` file for the strategy itself.

### 3️⃣ Phase 3: Validate Results

**Run:**
```bash
pnpm backtest:validate -- \
  --strategy order-block-fvg \
  --symbol BTCUSDT \
  --interval 1h \
  --start 2024-06-01 \
  --end 2024-12-31
```

**What to validate:**
- ✅ Profit Factor > 1.5 (minimum target)
- ✅ Positive PnL in the test period
- ✅ Win Rate maintained or improved
- ✅ Max Drawdown under control (<10%)

### 4️⃣ Phase 4: Walk-Forward Analysis (Robustness)

**Run:**
```bash
npm run backtest:walkforward -- \
  --strategy order-block-fvg \
  --symbol BTCUSDT \
  --interval 1h \
  --start 2023-01-01 \
  --end 2024-12-31 \
  --training-months 6 \
  --testing-months 2 \
  --step-months 2 \
  --param targetMultiplier=1.5,2,3
```

**What to evaluate:**
- Performance degradation < 30% (in-sample vs out-of-sample)
- Consistency across testing periods
- Overall robustness (ROBUST or NOT ROBUST)

## Optimized Parameters by Strategy Type

### Smart Money (Order Blocks, Fair Value Gaps)
- `lookbackPeriod`: 30-60 candles
- `orderBlockVolumeMultiplier`: 1.2-1.8x
- `targetMultiplier`: 1.5-3.0 (focus on increasing R:R)

### Momentum/Trend (Larry Williams, Moving Averages)
- `lookbackDays`: 3-7 days
- `rsiPeriod`: 10-16
- `targetMultiplier`: 2.0-3.5 (increase targets)

### Mean Reversion (Connors RSI2)
**MAIN FOCUS:** Increase targets and reduce stops to improve R:R
- `rsiOversoldLevel`: 5-15
- `targetPercent`: 0.5-2.0% (INCREASE - was too low)
- `stopLossPercent`: 1.5-2.5% (REDUCE - was too wide)

## Success Metrics

### Before Optimization (Jun-Dec 2024)
| Metric | Current Value | Target |
|--------|--------------|--------|
| Profit Factor | 1.13-1.36 | >1.5 |
| PnL % (6 months) | -3.75% to +0.93% | >3% |
| Win Rate | 28-67% | Maintain |
| Max Drawdown | 3-5% | <10% |

### After Optimization (Expected)
| Metric | Target | Ideal |
|--------|--------|-------|
| Profit Factor | 1.5-2.0 | >2.0 |
| PnL % (6 months) | 3-8% | >10% |
| Win Rate | 30-70% | Maintain |
| Max Drawdown | <8% | <5% |

## Troubleshooting

### Optimization is too slow
- Reduce `--parallel` from 4 to 2
- Reduce the parameter grid (fewer values)
- Use a shorter period (6 months instead of 2 years)

### No configuration passes the filters
- Reduce `--min-win-rate` from 30% to 25%
- Reduce `--min-profit-factor` from 1.3 to 1.2
- Widen the parameter grid

### Performance is worse after optimization
- Overfitting! Use walk-forward analysis
- Widen the parameter grid (less granular)
- Increase the optimization period

## Suggested Schedule

**Day 1:**
- ✅ Run `pnpm optimize:full` (3 stages, supports resume)
- ✅ Review summary.txt and optimal-config.json

**Day 2:**
- ✅ Apply the values of optimal-config.json by hand (Phase 2)
- ✅ Validate main strategies
- ✅ Compare before/after metrics

**Day 3:**
- ✅ Walk-forward analysis on the top 5 strategies
- ✅ Fine-tune if necessary
- ✅ Document final results

## Generated Files

```
apps/backend/output/
├── optimizations/
│   ├── order-block-fvg_BTCUSDT_1h_2024-12-09.json
│   ├── liquidity-sweep_BTCUSDT_1h_2024-12-09.json
│   └── ... (10 files)
│
├── validations/
│   ├── order-block-fvg_BTCUSDT_1h_after_optimization.json
│   └── ... (comparisons)
│
└── walkforward/
    └── order-block-fvg_BTCUSDT_1h_walkforward.json
```

## Next Steps

After successful optimization:

1. **Commit the changes**
   ```bash
   git add strategies/builtin/*.pine
   git commit -m "feat: optimize strategy parameters (PF 1.13-1.36 → 1.5-2.0)"
   ```

2. **Update documentation**
   - Add optimized metrics to README
   - Update ../archive/BACKTEST_ANALYSIS_2024.md

3. **Prepare for live trading**
   - Test with paper trading (simulator)
   - Monitor real-time performance
   - Adjust position sizing

## Quick Commands

```bash
# 1. Full optimization (3 stages with resume)
pnpm optimize:full

# 2. Validate a strategy
pnpm backtest:validate -- --strategy <name> --symbol BTCUSDT --interval 1h --start 2024-06-01 --end 2024-12-31

# 3. Compare results
pnpm backtest:compare -- output/validations/*order-block-fvg*.json

# 4. Walk-forward (robustness)
pnpm backtest:walkforward -- --strategy <name> --symbol BTCUSDT --interval 1h --start 2023-01-01 --end 2024-12-31 --param minConfidence=60,70,80
```

---

**Note:** This workflow aims to systematically improve all strategies to meet industry benchmarks (PF 1.5-2.5, consistently positive PnL).
