# Engineering notes

Facts about the exchange, the order of some steps and the chart that the code alone does not show. Each one comes from a real failure. Read the notes of a file before changing it. Backend paths start at `apps/backend/src/`, chart paths at `apps/electron/src/renderer/` or its `components/`.

## Binance behaviour

- `services/user-stream/handle-account-events.ts`: ACCOUNT_UPDATE with `pa=0` usually arrives in the same burst as the ORDER_TRADE_UPDATE that carries the real exit price, fee and PnL. The close waits 3 s so that `handleExitFill` writes first; closing at once wins the race and loses the real exit data.
- `services/binance/binance-futures-user-stream.ts`: a pyramid fill sends TRADE_LITE, ACCOUNT_UPDATE and ORDER_TRADE_UPDATE in one frame, handled in parallel. The merged quantity and price come from the exchange; `existing + added` counts the fill twice and sizes the stop too large. The sum is only the fallback when the exchange does not answer.
- `services/binance/binance-futures-user-stream.ts`: the user stream is not a heartbeat. An idle wallet is silent for hours, so silence never forces a reconnect (15,450 false reconnects in a day, each opening a 1-3 s window where events are lost). The threshold only feeds the health dot; the SDK's ping/pong owns liveness. User data uses the private subdomain (`usdmPrivate`); legacy `usdm` was retired on 2026-04-23.
- `services/user-stream/handle-order-update.ts`: liquidations arrive with order type `LIQUIDATION`. EXPIRED and REJECTED kill an order exactly like CANCELED. The matching of an order id against the stop and target ids chains with `||`: with `??` a non-matching stop hides a matching target.
- `services/user-stream/handle-algo-update.ts`: `getOrder()` does not know algo ids, so the algo's final state is mirrored in `orders`; otherwise the sweep stamps a filled stop as EXPIRED.
- `services/order-sync/order-sync.ts`: `getOrder` fails for two opposite reasons. Order gone ("Unknown order", "older than") → EXPIRED; transient (-1003, network, ban, 5xx) → keep for the next cycle. An order found live was created after the snapshot. An unknown status never becomes EXPIRED.
- `services/position-sync/position-sync.ts`: an orphan close never uses the mark price as exit price (it books a stop loss as a profit). It stays `SYNC_INCOMPLETE` with null exit price and PnL, and `scripts/maintenance/reconcile-execs-with-binance.ts` fills it later.
- `services/audit/audit-fees-balance-pnl.ts`: Binance's `realizedPnl = 0` is true (nothing realised yet); a local recomputation with a null exit price invents profit.
- `services/binance/binance-futures-client.ts`: V3 endpoints carry neither `leverage` nor `isolated`; `/fapi/v1/symbolConfig` is the source, with `notional / initialMargin` as the fallback. When both miss, `LeverageUnavailableError` is thrown: a silent 1x produced entries of 6% of the intended size. symbolConfig returns 700+ rows without a filter. -4046 and -4067 are "margin type already set".
- `services/binance/binance-time-sync.ts`: -1021 cannot be fixed with `recvWindow` when the local clock is ahead. One process-wide offset is read live by every client (override of `getTimeOffset`), so the retry of the same call signs with the new offset. A failed `/time` keeps the last offset.
- `services/binance/binance-errors.ts`: errors arrive as `{code,msg}`, `Error`, `{body:{code,msg}}` or nested in `cause`. -2011 on a cancel means the order is already gone.
- `services/binance/binance-futures-data.ts`: the mark price stream gives the funding rate as a fraction (0.0001) and REST callers expect percent, hence `* 100`; the stream has no `interestRate`, so the cached path returns 0 for it.
- `services/binance/binance-futures-queries.ts`: fees are summed only for the trades of the entry (or exit) order id when it is known; the time-window sum mixes other trades and is only for older rows.
- `services/income-events/syncFromBinance.ts`: `/fapi/v1/income` accepts at most 7 days per call and 1000 rows per page, and keeps about 6 months.
- `db/schema/trading.ts` (`incomeEvents`): one trade emits several income events with the same `tranId`; the unique key needs `incomeType`, otherwise commissions are dropped.
- `services/income-events/matcher.ts`: funding is matched by wallet + symbol + time window, never by `executionId`, and a zero never overwrites a stored value.
- `routers/futures-trading/protect-market-order.ts`: `avgPrice` of a MARKET answer can be 0 or empty under load; the clicked price is never used as the entry price.
- `services/binance/binance-ws-stream-base.ts`: `reconnected` fires once per wsKey, so it is deduplicated. The SDK typings omit the `error` event.

## Order that matters

- `server/start-services.ts`: custom symbols load before the server listens (otherwise composite symbols are asked from Binance and return 400); the time offset is awaited before any signed client.
- `routers/futures-trading/position-mutations.ts`: a reverse sends both legs in the SAME direction, the first `reduceOnly`. A second concurrent reverse is refused with CONFLICT, never queued. The paper reverse locks the row with FOR UPDATE and cancels the pending orders of the old side. The balance is incremented once: `closeExecutionAndBroadcast` already does it when a trade row exists. After a failed open leg the wallet is refreshed before the error.
- `routers/trading/order-mutations.ts`: the MARKET entry inserts its trade row itself; waiting for the user stream loses the race against the `orders` insert.
- `services/executions/write-op-mutex.ts`: the lock is in-process only; a slot that was never released is never cleaned (`lastReleasedAt = 0`).
- `services/wallets/wallet-broadcast.ts`: every close goes through `closeExecutionAndBroadcast` (guarded UPDATE → balance → `order:update` → `position:closed`); toasts stay with the caller. `closed: false` means another path won.
- `services/user-stream/handle-untracked-fill.ts`: if a same-side open trade exists, position-sync owns it and the fill does not insert another. Leverage and liquidation price come from separate calls.

## Analytics

- `routers/analytics/*`: trades with a null exit price (SYNC_INCOMPLETE) are excluded; income events are the source for live wallets; month boundaries are UTC; the equity curve starts at `initialBalance` because transfers are added as events.
- `services/income-events/maxDrawdown.ts`: a transfer shifts balance and peak together, so it is neither gain nor drawdown.
- `services/wallets/fee-service.ts`: `/fapi/v3/account` can omit `feeTier` despite its type; the VIP level then comes from the observed rates, else 0.

## Liquidation price

- Isolated margin on USDT-M: the position is liquidated when the margin plus the open result equals the maintenance margin. LONG: `(margin - quantity * entry + cum) / (quantity * (MMR - 1))`. SHORT: `(margin + quantity * entry + cum) / (quantity * (MMR + 1))`. The maintenance bracket (`MMR`, `cum`) is chosen by the notional.
- The default brackets are for paper wallets and for estimates made before the brackets of the symbol arrive. The real ones come from `/fapi/v1/leverageBracket`.

## Chart

- `utils/canvas/CanvasManager.ts`: the Y axis is locked to the raw bounds of the last explicit fit (load, symbol/interval/chart-type swap, `>>` reset, vertical zoom reset). Horizontal pan, zoom and ticks never refit price; only volume bounds follow the viewport, otherwise bars would overflow their band.
- `utils/canvas/ViewportNavigator.ts` `panVerticalOffset`: needs the LOCKED bounds. Bounds derived from the current viewport make the pan run faster than the mouse after a vertical zoom.
- `utils/canvas/CanvasManager.ts`: `getCachedRect` exists because `getBoundingClientRect` on every wheel/mousedown forces a reflow during pan and zoom.
- `utils/canvas/CanvasManager.ts`: macOS hands a zero-size canvas during display reconfiguration or a Space switch. Drawing into it loses GPU state, so the frame is skipped and the dirty flags stay set.
- `utils/canvas/CanvasManager.ts`: the offscreen snapshot can keep the old size after a resize while hidden; drawing it stretches the candles, so a size drift discards it.
- `utils/canvas/priceTagUtils.ts`: the luminance threshold for black/white tag text is 0.55, tuned so yellow, cyan and gold get black text.
- `utils/canvas/perfMonitor.ts`: live stream `received - flushed` is what throttling and coalescing dropped.
- `Chart/ChartCanvas.tsx`: a theme switch must drop the base-layer snapshot; an overlay-only frame would restore grid, axis and gutter in the old colours until the next tick.
- `Chart/ChartCanvas.tsx`: ESC during a drawing edit cancels the edit (and reverts a drag) before it deselects.
- `Chart/ChartCanvas.tsx`: position ids on the canvas are `position-SYMBOL-LONG|SHORT`; mutations need the id of the execution in the database.
- `Chart/ChartCanvas/ChartPanelHeader.tsx`: split from `ChartGridPanel` so the hover store does not re-render the panel content on each tick.
- `Chart/ChartCanvas/closeOrderTargetParser.ts`: grammar of the close target: `null`, `ts-disable`, `sltp:<type>:<ids>`, `exchange-order-<id>`, `exchange-algo-<id>`, `<execution id>`.
- `Chart/ChartCanvas/useChartTradingActions.ts`: a chart entry is refused while leverage or balance load. Defaulting to 1x once sent 0.006 BTC when about 1 BTC at 15x was meant.
- `Chart/ChartCanvas/useChartTradingActions.ts`: Binance open orders are eventually consistent. A cancelled order id can still be listed for several seconds, so the old entry order id stays block-listed during the cancel+create of a drag.
- `Chart/ChartCanvas/useChartTradingActions.ts`: the flash fires before the optimistic null-out, and loading is cleared later, so the cancel is visible.
- `Chart/ChartCanvas/useChartTradingData.ts`: `position:update` / `position:closed` patch the caches in the same frame; polling only runs while the socket is down. Trailing and auto-trading config only change by user mutations.
- `Chart/ChartCanvas/useChartTradingData.ts`: an optimistic order lives while its mutation is in flight or its 7 s TTL runs; dropping it when the mutation resolved made the order vanish until the refetch.
- `Chart/ChartCanvas/renderers/renderORB.ts`: two sessions whose opening range used the same candles are merged; ORB avoids red/green so it is not confused with FVG.
- `Chart/renderPositions.ts`: the break-even line prefers Binance's `bep` (from ACCOUNT_UPDATE), which holds the fees really paid; the round-trip taker estimate is the fallback for paper trades and before the first ACCOUNT_UPDATE.
- `Chart/renderPositions.ts`: the SL/TP buttons stay on the line even when an SL/TP exists, so it can be repositioned without searching for it off-screen.
- `Chart/renderPendingOrders.ts`: the hitbox is the info tag only, never the full line, so a drag on the line pans the chart.
- `Chart/orderLineDrawing.ts`: "has buttons" is `showSl || showTp`; `??` would stop at `false`.
- `Chart/useKlineRenderer.ts`: near-doji bodies get at least the wick thickness, or they vanish.
- `Chart/useOrderDragHandler.ts`: a click on a disabled SL/TP button is consumed, so it does not fall through to an entry drag.
- `Chart/useChartCanvas.ts`: the pan flag is released on unmount; otherwise streams stay throttled forever.
- `Chart/drawings/renderers/renderHorizontalLine.ts`: the axis tag is drawn after the clip is restored because it sits over the price scale.
- `Chart/drawings/renderers/renderPosition.ts`: percent badges are signed by P&L, not by price delta, so a SHORT target below entry reads `+`.
- `Chart/drawings/useOHLCMagnet.ts`: the snap distance is returned so the caller picks the closest of handle and candle vertex.
- `Chart/utils/priceTagBuffer.ts`: tags are buffered per CanvasManager and cleared at the start of each frame, so two charts do not mix tags.
- `Chart/ChartCanvas/renderers/renderIchimoku.ts` and overlays: axis tags are drawn outside the chart clip to reach the price scale.
- `Chart/drawings/useDrawingInteraction.ts`: a handle and a candle vertex compete by distance, with a 4 px bias for the handle, so two targets at the same distance pick the handle. Cmd/Ctrl bypasses both; losing the window focus clears the bypass because the keyup never arrives.
- `Chart/drawings/drawingHandles.ts`: a snap copies the index stored in the drawing. Mapping the pixel back adds half a bar, and two lines on the same candle ended half a bar apart.
- `Chart/ChartCanvas.tsx`: `useTradingShortcuts` keeps the `onEscape` of its first render, so that callback may only read refs and stores.
- `Chart/ChartCanvas/useGenericChartIndicators.ts`: the live kline array comes from `klineSource` and is newer than the `klines` prop; a re-render with the same prop must not put the older array back.
- `Chart/ChartCanvas/renderers/types.ts`: an indicator parameter stored with the wrong type is ignored and the renderer uses its own default.

## Findings kept on purpose

- `submitNewOCO` is deprecated. The new endpoint takes another request (above and below legs), so changing it changes the order that is sent.
- The stored API keys use aes-256-cbc. Another mode needs a migration of the stored keys.
- The %K of the stochastic RSI smooths values that are already smoothed. Changing it moves every signal that reads it.
- With a perfectly constant ATR, the market regime filter reads extreme volatility. It only happens with synthetic candles.
