# Strategies

A strategy is one Pine Script v5 file (`.pine`) that the [PineTS](https://github.com/QuantForgeOrg/PineTS) engine runs.
The chart, the backtest and the robot read the same files.

```
strategies/
├── builtin/    # strategies that ship with the app (MM_STRATEGIES_DIR)
└── user/       # the user's own strategies, not versioned (MM_USER_STRATEGIES_DIR)
```

Two strategies are written in TypeScript instead: see `src/services/pine/coded-strategies.ts`.

## File format

The comments before the first line of code are the metadata:

| Header | Meaning | When absent |
|---|---|---|
| `@id` | Name the app stores in profiles and trades | file name |
| `@name`, `@description`, `@author`, `@version` | Texts shown on screen | file name, empty, `MarketMind`, `1.0.0` |
| `@tags` | Comma-separated list | empty |
| `@status`, `@enabled` | Whether the strategy is offered | `active`, `true` |
| `@timeframes` | Timeframes the strategy was tested on, shown beside its name | empty |
| `@requires-tf` | Other timeframes the script asks for with `request.security` | empty |
| `@strategyType`, `@momentumType`, `@volumeType` | Kind of strategy, read by the entry filters | none |
| `@param <name> <text>` | Description of an input | none |

The default of a parameter comes from its `input.int` or `input.float`.

## Plots

The app reads five plots by title. All of them use `display=display.none`.

| Plot | Value |
|---|---|
| `signal` | `1` opens a long, `-1` opens a short, `0` does nothing |
| `stopLoss` | Price of the stop. It is moved to at least 1% away from the entry |
| `takeProfit` | Price of the target |
| `confidence` | 0 to 100, 70 when absent |
| `exitSignal` | `1` closes a long, `-1` closes a short |

```pine
// @id my-strategy
// @name My Strategy
// @timeframes 4h

//@version=5
indicator('My Strategy', overlay=true)

fast = ta.ema(close, input.int(9, 'fastPeriod'))
slow = ta.ema(close, input.int(21, 'slowPeriod'))
atr = ta.atr(14)

longEntry = ta.crossover(fast, slow)
shortEntry = ta.crossunder(fast, slow)

plot(longEntry ? 1 : shortEntry ? -1 : 0, 'signal', display=display.none)
plot(longEntry ? close - 2 * atr : shortEntry ? close + 2 * atr : na, 'stopLoss', display=display.none)
plot(longEntry ? close + 4 * atr : shortEntry ? close - 4 * atr : na, 'takeProfit', display=display.none)
plot(70, 'confidence', display=display.none)
plot(shortEntry ? 1 : longEntry ? -1 : 0, 'exitSignal', display=display.none)
```

## Where the code is

| File in `src/services/pine/` | Does |
|---|---|
| `strategy-library.ts` | Joins the two folders and the coded strategies |
| `PineStrategyLoader.ts`, `strategy-metadata.ts` | Read the files and their headers |
| `PineStrategyRunner.ts` | Runs a script over candles |
| `strategy-plots.ts` | Turns the plots of a candle into an entry |
| `strategy-exit.ts` | Decides when a trade closes by signal or by time |

The list is read again when a file is added or removed. An edit to an existing file needs a restart of the backend. Test it with the commands in [docs/BACKTEST.md](../../../docs/BACKTEST.md)
before turning it on.
