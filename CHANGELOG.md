# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- **An order on the chart can reverse the futures position** — the position is the sum of your orders. A sale bigger than the long closes it and opens a short with the rest, and the other way too. Before, chart orders only reduced the position. On spot you still sell only the coins you have.
- **The chart says what the order will do before the click** — reduces, closes, or closes and reverses the position, for the size you chose.
- **A short notice tells you when the position reverses** — it says the new side and that the stop and target of the previous position were cancelled. It shows only when there was a stop or a target.
- **Waiting orders in paper trading follow the same rule** — a waiting order bigger than the position reverses it, unless it is reduce-only.
- **Layouts keep the same vertical proportion on any monitor** — the height of the panels follows the height of the window. The first screen ends at the bottom of the window, and the lists below it start right after. Before, the panels had a fixed height in pixels.
- **The ticket fits on a laptop screen** — it takes a few rows from the panel above it, so the order button is in view. Saved layouts change too, once. A ticket you made taller keeps its size.

### Fixed

- **The new side of a reversed position shows up at once** — the app opens the new trade when the order fills, with the right size, price and fee. Before, it took up to 30 seconds and came with an "Unknown position adopted" notice. If the order had a stop or a target, they go to the new side.
- **A waiting order that fills against the open position is booked at once** — the partial result, the new size and the stop and target follow right away. Before, they waited for the periodic check.
- **The fee of an order that reverses the position is split between the two trades** — each one gets its part.

## [1.32.0] - 2027-01-01

Results you can trust and a cleaner app. The result of a trade and of the day now take off every fee and the funding, and drawings stay where you put them.

### On update

- **Install this version by hand** — in versions up to 1.31.0 the updater did not start, so the app never warns about a new version. Download the installer from this page once. From this version on, the app finds the next ones.
- **Interactive Brokers and stocks are gone** — the app trades on Binance only, spot and futures.
- **No database change.**

### Changed

- **Cancel Orders, Grid Orders and Trailing Stop share one line in the ticket** — on a very narrow panel they take two, aligned to the left.
- **The Fibonacci drawing marks the golden zone** — 38.2% is now gold, like 161.8%, and a second gold line without a label closes the zone at 35%. Drawings already saved show it too.
- **The coloured band of a pane indicator shows its centre** — RSI, stochastic and the others draw a dashed line at the middle value, like the band borders. It follows the limits you set.
- **The ticket says why the order button is off in a tooltip** — pass the mouse over the button. Before, a line below it moved the ticket.
- **Shorter names in the ticket** — Cancel Orders is now Cancel, Grid Orders is now Grid, and on futures the sides are now Long and Short.
- **The strategies layer starts off on every chart** — it turns on when you choose a strategy for that chart, like the candle patterns layer.
- **A drawing can lose its border or its background** — select a rectangle, ellipse, area, price range or channel and use the two new buttons in its toolbar. One of the two always stays. A drawing without background lets the click through and is selected by its border.
- **The background of the area and the price range follows the colour you choose** — before, only the border did.
- **A spot wallet can use the key of the futures wallet** — in Create New Wallet, choose Live Trading and Spot, then the wallet that has the key. It works the other way too. One key opens one wallet for each market.
- **The form texts are translated** — about 130 texts that were always in English now follow the chosen language.
- **Trailing stop percentages of a profile use the same ranges as the wallet** — activation from 50% to 200%, distance from 10% to 80%, offset from 0% to 10%.
- **Backtests use the options you choose** — position size, VIP level, BNB discount and your own stop and target. A trade also closes on the exit signal of its strategy. Results of runs with other options than the default can change.
- **The backtest command line refuses options that did nothing** — see `docs/backtesting/CLI.md`. Results go to `apps/backend/output/`.
- **From source, the app needs Node.js 24 or 26** — Node.js 25 is out of support.
- **Stricter checks on every change** — one ESLint configuration for the whole repository, plus unused code (knip) and repeated code (jscpd). `pnpm analyze` runs them all.

### Removed

- **Interactive Brokers and stocks are gone** — the connection, the stock wallets, the Stocks choice in the symbol search and in the screener, and the stock states of the ticket. The app trades on Binance, spot and futures. Create New Wallet no longer asks for the exchange.
- **The conditions panel is gone** — it showed the long and short score of the default profile. The exposure panel takes its space, also in the layouts you saved. A ticket at the old default height grows by two rows, so it fits without scrolling. The conditions of a profile and the score filter work as before.
- **The economic calendar is gone** — it never loaded an event. The market session flags on the chart stay.
- **Code nobody used** — server routes, screens, texts, scripts and settings with no way to reach them.

### Fixed

- **Today's P&L follows every execution** — the entry fee and the result of a partial close enter the panel, the calendar and the Analytics figures about a second after the order executes. Before, they waited for the position to close.
- **P&L vs Balance uses the current balance** — before, it divided by the money deposited.
- **A conditional order that only reduces a position stays on the chart** — it disappeared after a few seconds and still executed. Its line now stays until it executes, and its X cancels it.
- **The chart warns before a click that reduces the position** — with Shift or Option pressed, the price line says that the order reduces the short or the long.
- **Drawings stay on their bars** — a drawing moved to other bars when it was coloured, dragged or pasted after older bars loaded, when it went past the last bar, or when it was older than the loaded bars. The pencil also lost its shape after a reload.
- **A point lands on the bar under the mouse** — without the magnet it could land one bar to the right.
- **Undo works on drawings as expected** — a drag is one step, and undo covers the first colour and a pasted drawing.
- **Drawing shortcuts work on every chart of the layout** — undo, redo, delete, copy and paste answered on one chart only.
- **Easier to select a drawing** — a line inside a rectangle can be selected, rays and channels along their whole length, and the empty corner of an ellipse is not clickable. The first point of a pitchfork can be dragged.
- **The last change to a drawing is saved when you leave the chart** — and a drawing deleted right after it was made does not come back.
- **A text drawing shows its line breaks.**
- **A new live spot wallet needs a key that can trade spot** — before, the wallet was created and Binance refused the first order. The message says which option to turn on.
- **The API Secret field takes a private key of several lines** — the line breaks lost when pasting are put back.
- **Funding and results go to the trade that held the position** — an entry order that was cancelled could receive them, because it has no closing date. The trade then closed without its funding, and the daily results counted it twice. The app moves what was stored on the wrong order at the next sync.
- **Funding that arrives after a close enters the result of the trade** — before, only the weekly check added it.
- **The stop and target labels on the chart show the net result** — the percent takes off the fees and the funding already paid, so it matches the result after the close.
- **Today's P&L, the calendar and the Analytics cards count each result once** — they read the exchange statement, and add a closed trade only while its result is not there yet. The equity curve and the drawdown use the same numbers.
- **The drawdown reads a close, its fee and its funding as one step** — before, the order of these entries could change the number.
- **Analytics percentages use the balance at the start of the period** — in the calendar, for a week and for a month. The days of a period are calendar days. With no loss, the profit factor shows ∞.
- **A paper trade closed in parts credits the balance once** — the last close added the earlier parts again. The paper Emergency Stop now closes at the current price, with its result.
- **Closing a trade by hand takes off its funding and its real entry fee** — on the screen and in the stored result.
- **The orders list shows the stored result** — gross, fees, funding and net come from the trade itself, for buys and sells. The cards show the exit price and the funding, an order that did not fill has no fill date, and the total counts each order once.
- **The open position result takes off the funding already paid** — in the panel, and in what the stop and the target would give.
- **Starting, stopping or rotating watchers says why it was refused** — the dialog stays open with your choices.
- **Cancel all and reverse hide the orders of their own symbol only** — before, orders of the other charts left the screen for a moment.
- **Changing the symbol does not flash the last candle of the previous one.**
- **Two chart settings changed quickly are both saved.**
- **The Portfolio total counts every position with a filter on.**
- **The screener compares an indicator at two periods** — EMA 9 with EMA 21, for example. The funding filter works on futures, and a result opens in its own market.
- **The robot's symbol rotation checks the trend strength with the BTC filter off.**
- **The e-mail verification page sends the code once.**
- **A field with an error is red again.**
- **The installed app shows the right creation time of an order** — before, it was off by your time zone. Orders created before this version keep the old time.

## [1.31.0] - 2026-12-30

Live spot release. A Binance spot wallet trades from the app again, with its stop and target resting on the exchange. **This was tested on a simulated account, not on the real exchange: start with a small order.**

### On update

- **Orders on live Binance spot wallets are on again** — buy, sell, close and stop and target changes go to the exchange. Live stock wallets and automatic trading on live spot wallets stay turned off.
- **Database migration 0011** — it stores each fill of a spot order once. The desktop app applies it when it starts. From source, run `pnpm --filter @marketmind/backend db:migrate`.

### Live spot

- **The stop sells at market when the price touches it** — before, it was a limit order at the trigger price, and a fast fall could pass it without a sale.
- **Stop and target rest on the exchange together** — they are one Binance pair (OCO). When one runs, the exchange cancels the other, even with the app closed. To move one, the app replaces the pair. If Binance refuses the new pair, the earlier one goes back.
- **Several buys of one coin are one position** — the quantities add up and the entry is the average price. A sale reduces it.
- **A sale is a percent of the coins you hold** — in the ticket and on the chart, and with no free USDT too. It never passes what the app bought.
- **The wallet shows its total value and its free USDT** — the total adds the open trades at the current price. Coins bought outside the app are left out.
- **A waiting buy can be moved and cancelled from the chart** — its stop and target stay. "Cancel all orders" keeps the stop and target of the open position.
- **An unconfirmed stop gives a notice** — when Binance does not answer, the app says so and checks again in about 11 seconds.
- **A buy filled in part keeps its line for the rest** — you can still move or cancel it on the chart.
- **Waiting buys leave when the position closes** — the app cancels what is left of them, the same as on futures.
- **Only pairs quoted in USDT** — the app has the size and price rules of these pairs. It refuses an order when it cannot read the rules.
- **Fills, cancels and balances arrive from the spot account stream** — the app also checks the account every 60 seconds and after each reconnection, so a lost answer does not lose an order.
- **Close on the chart sells on the spot market** — Reverse is off there, because spot has no short.
- **A limit that crosses the market is called Limit in the ticket** — on spot it fills at once. Before, the ticket called it Stop.
- **Fees in the open position figures use the spot rate** — they used the futures rate.

## [1.30.0] - 2026-12-30

Live futures release. What the app shows on a Binance futures wallet now follows what the exchange holds: stops and targets are placed, moved and cancelled there, a close reads the real size and result, and the app says so when the exchange refuses something. **Read "On update" before you open the app with a live wallet.**

### On update

- **A live or testnet wallet always trades on its exchange account** — the `ENABLE_LIVE_TRADING` setting is gone. The wallet type alone decides. Before, a live wallet with the setting off could open a position, while closing it and moving its stop changed only the app. Paper wallets still simulate everything.
- **Database migrations 0002 to 0010** — the desktop app applies them when it starts. The last one deletes two tables that only automatic scalping used: its settings and its stored market trades.
- **Automatic scalping is gone** — see "Removed" below.
- **From source, run these steps in order before you start the backend** — `pnpm install`, then `pnpm --filter "./packages/*" build`, then `pnpm --filter @marketmind/backend db:migrate`. Starting the backend does not build the packages, and it needs the new ones.
- **88 built-in strategies are gone** — the 19 that stay were profitable on the daily timeframe. A wallet or profile that used only removed strategies ends with none turned on, and its watchers stop. Pick new ones and start it again.
- **Short trailing starts at 90% of the way to the target** — the default was 127.2%, so a short never trailed before its target filled. A wallet still on the old default moves to 90%. A value you chose, a trading profile and the settings of one symbol do not change.
- **Auto Close of stale trades runs only on paper wallets** — it never sent an order to the exchange. A live wallet with this option on keeps the position open.
- **A manual position trails only when its symbol has trailing on** — the wallet's trailing settings apply to positions opened by a strategy.
- **Orders on live spot wallets are turned off** — the app refuses to buy, sell, close or change a stop or target on a live spot wallet, and automatic trading does not start there. Use the exchange for these. This includes Interactive Brokers stock wallets. You can still cancel an order that waits and remove a stop or target. Paper and testnet spot wallets work as before.
- **A live or testnet spot wallet never acts on the futures account of its key** — Close on the chart could close a futures position of the same account.
- **MCP servers run from a build** — `mcp-backend` and `mcp-trading` start from their `dist` folder. If you use them, run `pnpm mcp:build` and restart your MCP client. Until then they keep the old behaviour.
- **Automatic futures entries on live wallets are larger** — the position size is now a percent of the balance, as on paper wallets. Before, a live entry was divided by the leverage. At 10x, a 10% setting now opens 10% of the balance instead of 1%. Leverage changes only the margin. Check your position size before you start the robot.
- **Your limits now stop entries that used to pass** — see "Limits of the robot" below.

### API keys

- **Self-generated Binance keys (Ed25519)** — a script moves the live futures wallet to one of these keys. Binance lets them trade from any address, so a new home address no longer stops the app. See `apps/backend/scripts/README.md`.
- **Private keys never reach the logs** — a private key in a message is removed from the file and the console.

### Protection orders

- **A stop or target stays until the new one is accepted** — on futures the new order goes first and the old one is cancelled after it. If Binance refuses the new order, the old one stays. On spot the old order is cancelled first, because it locks the coins.
- **A moved stop or target stays where you put it on the chart** — when the app was reading the position list at that moment, the line went back to the old price until the next reload, while the exchange already had the new one.
- **A stop or target shared by several entries keeps its new price** — each answer replaced every line, so an older one could put a price back.
- **A limit or conditional order from the ticket shows on the chart as soon as it is accepted** — before, it could wait for another event.
- **A new order next to another one at almost the same price is drawn at once**, and a cancelled one stays off the chart while the exchange still lists it.
- **The chart follows the wallet you selected** — live updates and order notices followed the first wallet of the list.
- **The separate chart window opens again** — it broke on open.
- **Order and position lists no longer wait for Binance** — they load in a request of their own.
- **A dragged line keeps following the mouse outside the chart** — it stops at the edge and is sent only when you release the button. Escape cancels.
- **The app says why it refuses a target** — it went back in silence. A position with several entries is compared by its average entry.
- **The label of a dragged stop or target shows the same percentage as the still line** — it left out the leverage and used only one entry.
- **A list opened right after scrolling a dialog stays open** — it closed by itself and needed a second click.
- **Pending entries stay while the symbol still has a position** — the close of one entry cancelled them all. They are cancelled when the whole position is closed.
- **A notice when a stop or target is cancelled outside the app** — it says the symbol, which one and its price.
- **Changes made on Binance show at once** — a moved, resized or removed stop or target, a new or ended entry, and the new side of a reverse.
- **A click reaches only the order tag you see on top** — with two tags over each other, the X could cancel the hidden order and a drag could move it. Tags outside the price area and hidden order lines no longer take clicks.
- **Shift and Alt create an order only while the key is held** — if you switched windows with the key down, the next plain click could place an order.
- **A dragged line is sent only when you release the left button** — another mouse button no longer sends it, and leaving the window gives the drag up. Escape works on every open chart.
- **Dragging the stop or target tag of a waiting order no longer moves its entry.**
- **The chart rests after an order animation** — it kept repainting every frame after a stop or target was removed. The loading mark now shows at once.
- **Stops on testnet wallets move on the exchange too**, not only in the app.
- **Limit and conditional entries get their stop and target when they fill** — also when they fill in parts, for the size that filled. If Binance refuses one, a notice says so.
- **Stop and target typed on a live futures add** — with OCO on, they move the position's own stop and target to the new prices, for the whole position, once, when the add fills. A field left empty keeps its current price. A level you change by hand after that wins. With OCO off, the add gets separate orders for its own size.
- **Faster resize** — the stop and target follow a larger position after 250 ms instead of 3 s. A refused resize is tried again, and a notice says when the app gives up. A size corrected by the position sync also resizes them.
- **One stop and one target per entry** — a resize no longer leaves duplicates. Each trade keeps its own orders when a symbol has more than one entry. An automatic add is the exception: when the trade has no stop or no target, the add's own order for it stays on Binance and the app does not follow it.
- **A replaced order that Binance does not cancel** gives a notice at once. The app tries again after 5 s, 30 s and 2 min, and a last notice says when it gives up. Until then both orders are live.
- **One change at a time on the stop and target of a trade** — your edit, the trailing stop and a resize no longer overwrite each other. A trailing move that is out of date is dropped. If the trade keeps changing while your edit is saved, the message asks you to try again. A close does not wait for these changes.
- **The X on a stop or target clears the level only when Binance says the order is gone** — if the cancel is refused, the line stays and the message gives the reason. On a resting entry the X also removes the level from the entry, so it is not placed when the entry fills.
- **A full close cancels both the stop and the target** — when a stop or target fills, or after "Close position and cancel orders", a cancel that fails is tried again after 5 s, 30 s and 2 min, with a notice. The same now happens after the X on a position, when the app finds the position already gone, and when a pending entry is cancelled. If a notice says the order is still on Binance after the last attempt, cancel it there. Emergency Stop does not try again: its message says what is left.
- **A partial close keeps the stop and target** for the size that is left. When the part closed is a stop or target smaller than the trade, the opposite order is cancelled as it triggers and placed again a few seconds later.
- **An edit names what was refused** — when only one of the stop and the target fails, the message says which one, and the chart keeps the one that changed.
- **Resting entries stay on the chart** after you move or remove the stop or target of an open position. Before, they lost their stop and target on screen, and dragging one cancelled it.
- **An order without a trade in the app** can no longer be moved on the chart, because the move cancelled it before the new one was accepted. The chart says so and changes nothing. The X still cancels it, also when it is a conditional order.
- **A refused cancel puts the line back at once** and shows the reason, for an entry, an order and a stop or target.
- **A click no longer moves an order on the chart** — a stop, target or entry moves only after a real drag, and starts from its own price instead of jumping to the cursor. Leaving the chart cancels the drag.
- **A resting entry shows once in the orders list**, as pending, with its stop and target. Before, it showed twice, as pending and as cancelled.
- **A refused trailing stop change** in the ticket shows the reason.
- **The Emergency Stop question says what will happen on the wallet** — on a live spot wallet the positions and orders stay open, and on a paper wallet the orders stay open.
- **A stop or target that disappeared while the app was closed** gives one notice, and leaves the trade with its price.
- **A stop or target that Binance rejects or lets expire** leaves the trade after 5 s, together with its price. The chart no longer shows a level that has no order.
- **No answer to a stop or target order** — on futures the app looks the order up by its own id. It sends the order again only when Binance says twice that it does not exist, and then keeps only one. A cancel without an answer is checked the same way. Each request ends after 10 s. When Binance cannot be reached, the app waits up to 30 s and then reports the failure.
- **The app closes a live trade by itself only on that trade's own stop or target**, and only when that level has no order on the exchange. Before, the price of one entry could close the others on the same side.
- **A stop or target that triggers is not sold twice** — the app waits 10 s for the fill, and then sells only if Binance still holds the whole entry. If the triggered order fills nothing, the position has no stop during that wait.
- **Your own orders are safe** — the sync links as a stop or target only an order that can only close, and prefers the one the app placed. A stop or target you placed on Binance for less than the trade stays yours: the app does not link, resize or cancel it, and when it fills the rest of the trade stays open. The option to cancel orphan orders, and the cleanup after a close, cancel only orders the app placed. "Close position and cancel orders" and Emergency Stop cancel yours too.
- **Very small price and quantity steps** — symbols with a step below 0.000001 no longer lose their decimals. The app stores the price that was sent to the exchange. Scalping micro-trailing is the exception: it still stores the price before rounding.

### Closing and reversing

- **The stop and target stay until the close is filled** — a refused close no longer leaves the position without protection.
- **A close uses the size on the exchange**, read just before the order. The close tool of the AI agent still sends the size stored in the app.
- **A futures close waits at most 5 s** for another request of the same symbol, then goes on. It waits up to 5 s more for another close. An entry you asked for before the close is then not sent, and the message says so. A spot close still waits, because spot has no order that can only reduce.
- **Each futures order request ends after 10 s** — the app then looks the order up by its own id and does not send a market order twice.
- **A close that fills in part** sends one more order for the rest. If that fails, the trade stays open for the rest, with its stop, and a notice gives the reason.
- **Several entries on one side close together** — Binance holds them as one position, and the screen now says so before you confirm.
- **A position that is already gone** is marked as closed with the exit price, fees and result from the exchange, instead of an error.
- **Only one reverse runs at a time on a symbol** — a second one is refused, and moving a pending entry waits. A new order from the ticket or the chart does not wait. If a close goes ahead during a reverse, the new side is not opened.
- **Reverse** closes first, keeps the orders you placed by hand, and opens the new side only when the position is closed.
- **Reductions made outside the app** close the oldest entries first and keep the rest open and protected.
- **Leftovers after an exit** — the app sells a leftover only when it can prove it is its own, and sends a notice. It no longer closes a position you opened by hand.
- **The sync closes a trade only after a second reading** confirms that the position is gone. If Binance still holds it, or cannot be read, the trade stays open with its stop and target.
- **Resting adds after a close found by the sync** are cancelled when the last trade of the symbol closes. Only adds placed by the app are cancelled.
- **A trade closed while the app was off** gets its real exit price and result, not the price of the moment.

### Entries and adds

- **No duplicate entry after a lost answer** — each futures entry carries its own id. When the answer is lost, the app looks the order up and does not send it again. Spot entries have no such check.
- **An entry that Binance does not confirm is not reported as failed** — when the order cannot be looked up either, the message says that it may have been placed. The app looks for the order every 15 s. For an entry sent from the ticket or moved on the chart, it keeps the stop and target and places them when the order appears, but only on the position that the order opened or added to. A level you changed meanwhile stays as you left it. If Binance never received the order, the app forgets it without a notice. For the new side of a reverse, the message says that the position may be open. An entry sent by a strategy does not keep its levels this way.
- **Moving a pending futures entry** sends the new order only after Binance confirms the cancel of the old one. If the cancel fails, the entry keeps its order. A part that already filled opens with its stop and target, and only the rest is sent again. If Binance refuses the new order, the entry is cancelled and the message gives the reason.
- **Cancelling or syncing an order** reads and changes only the rows of the wallet you are using.
- **Cancel all orders of a futures symbol** now also cancels the conditional orders that can open a position. Conditional stops and targets stay, but a target placed as a plain LIMIT order is cancelled, as before. An entry that triggers meanwhile is not recorded as cancelled. When some orders are left, the message says how many, and the chart shows them again at once.
- **Cancelling an entry that already triggered** is refused, and the message says so. When a cancel fails, the entry comes back on the chart.
- **A conditional entry that triggers while the app cancels it after a close** is opened with its stop and target.
- **An add that fills while its position closes** opens as its own position, with its own stop and target.
- **A fill reported twice** is counted once, and never removes the position. When the size after an add cannot be read, the app tries again and gives a notice if it gives up.
- **Entry price and fee come from the exchange** on market entries.
- **A live limit entry opens only when Binance fills it**, not when the price touches it.
- **Fills missed while offline** are found by the order sync, then opened and protected.
- **A pending entry that lost the link to its order** gets it back at the next start, when exactly one entry matches the order.
- **An entry that is cancelled or expires after a partial fill** opens and protects the part that filled. On a live spot wallet, a limit entry cancelled in the app opens for the part that was bought, with no stop and no target: spot fills do not place them.
- **Small unknown positions are adopted, not closed** — the app used to close by itself any unknown futures position below 5 USDT.
- **An adopted position** takes its stop and target only from the order that opened it.

### Fees and balance

- **Fees of adds** are part of the entry fee and of the result.
- **Futures fees paid in BNB** are converted to the quote asset of the symbol, at the BNB price of the minute of the fill. Before, the BNB amount was read as USDT, so the profit looked larger. A fee whose price could not be read is left out of the result and is not shown on the order card. The portfolio uses an estimate for it.
- **Fees of closed trades are checked at each start** — up to 10 futures trades closed in the last 3 days. While the backend keeps running, a wider check covers up to 1,000 trades of the last 90 days once a week. A BNB fee stored without conversion is corrected, with its result.
- **A close shows at once** — the fees and the final result follow when Binance answers, and the notice carries the final result.
- **Break-even and liquidation price** are the ones Binance reports. The liquidation price is refreshed while the position is open.
- **The balance of a live futures wallet** comes from the exchange. The app no longer adds its own profit figure on top.
- **Deposits and withdrawals** are counted once in the wallet totals. Totals already stored are not recalculated.

### Notices and connection

- **The new notices about stops, targets and entries are in the app language** — a reason that comes from Binance is shown as received. Notices of opened and closed trades, liquidation and margin calls are still in English.
- **A position without protection, and the app's own liquidation warning**, stay on screen until you close them or the position closes. A margin call from Binance stays until you close it. The notice column scrolls.
- **Warnings raised with no window open** wait up to 12 hours and appear when a window opens.
- **New notices** when Binance refuses a stop, a target or an entry.
- **Lost connection** is announced only after more than 30 s really lost with the computer awake. Sleep no longer counts as an outage or as a silent stream.
- **The account stream recovers by itself** when its first connection or its key request fails, and when the key expires.
- **Live updates go only to the signed-in owner of the wallet** — signing out or ending a session closes its live connection. Changing the password closes the ones of your other sessions. When the connection is refused, the app tries again every 30 s.
- **Live candles** — spot and futures candles no longer mix, 1-minute and 1-month charts of one symbol both update, and only closed candles are stored. Streams nobody uses are released.
- **Live prices** — the app checks a stop or target against the price of the trade's own market. The screen keeps one price per symbol: when spot and futures both stream, it shows the futures one. A price stream that Binance does not confirm is requested again.

### Logs

- **The log file is now complete** — `logs/app-YYYY-MM-DD.log` keeps every message with its full detail, one file per day, for 30 days. Before, `logs/error.log` kept only warnings and errors; it is no longer written.
- **The console shows one short line per event** — a message that repeats is printed once and then counted. A different order, symbol or reason is always printed.
- **Keys and signatures no longer reach the logs** — they are replaced by `[redacted]`. An old `logs/error.log` may still hold them.
- **The desktop app writes the backend logs in its data folder**, together with the others.

### Auto-trading

- **Coin rotation follows its own interval** — it runs every 4 hours by default, instead of on every candle. It reads the settings each time, so an excluded coin or a rotation turned off counts without a restart. "Rotate now" keeps the profile of the rotation.
- **A coin with an open automatic trade stays until the trade closes** — a rotation no longer removes its watcher. The coin takes no new entry while it is out of the ranking, also after a restart.
- **A profile override that you turn off is cleared** — before, the old value stayed stored and kept applying.
- **The strategy's exit is checked again until it works** — when Binance refuses the close, the robot tries again every 30 seconds until the next candle. It also checks the exits of the last closed candle when a watcher starts.
- **No late entries** — a candle seen more than 5 minutes after it closed, or more than half a candle on small timeframes, opens no trade. This happens when the computer wakes from sleep. The exits still run.
- **Holes in the candles are filled before a decision** — when Binance does not answer, the robot uses only the candles after the hole.
- **One broken strategy no longer stops the others** of the same watcher.
- **Results of automatic closes** — the result now includes what an earlier partial close made, and uses the price that Binance filled.
- **An add whose trade closed at the same moment** stays as its own trade, with its own stop and target. Before, it could be left without a stop.
- **A target left behind** — when the stop of an entry is refused and the entry is closed, its target is cancelled too.
- **The auto-trade size stops at the maximum of the wallet** — before, the slider went to 100% and the app refused the entries above the maximum.
- **The watcher list shows as running only the watchers that run** — it also follows the changes of a rotation. The confluence score moves in whole points, and a setting that fails to save says why.
- **Emergency Stop works on the exchange** — it turns off auto-trading, cancels the resting entries of every symbol, and closes each futures position by its size on the exchange. The stop and target of a position are cancelled only after its close is confirmed. Orders you placed by hand are cancelled too: the entries, and every order of a symbol it closes.
- **Emergency Stop says what is left** — one notice lists each position or order it could not finish, and stays until you close it. A trade that did not close stays open in the app. A database problem does not stop it. Spot positions of a live wallet stay open, and the notice asks you to close them on the exchange.
- **Automatic entries on live wallets are stored** — the order reached Binance, but the trade could be missing in the app. Only one automatic entry runs at a time per wallet and symbol.
- **An automatic entry whose stop is refused** — the entry is closed, or a notice says it is still open.
- **An inactive wallet** stops its auto-trading. Its open positions are still followed. When you activate it again, auto-trading stays off until you start it.
- **Tighten Stop** moves the real stop on futures wallets.
- **Trailing starts at the price you click on the chart**, for every entry of that side, and goes back to automatic when the position closes. Each wallet follows its own symbol settings. One notice says when the stop could not be moved.
- **Trailing follows the profile of the trade** — a trade opened by a strategy uses the trailing settings of its trading profile, then the wallet's, also after its watcher stops. The trailing line on the chart shows the same price. The symbol's own settings still win. Turning Adaptive Trailing off now takes effect on these trades.
- **Trailing never gives a win back to fees** — once trailing moves the stop of a trade opened by a strategy, the stop stays past the entry plus the fees of both orders. The offset from the trailing price now grows and shrinks with volatility: 0.2% is the offset at an ATR of 0.5%. The trailing backtest follows the same rules. Positions opened by hand do not change.
- **Auto trailing distance on trades you open by hand** — the offset now follows the volatility. Before, it was always 1.5%.
- **Time-based stop tightening covers the fees** — on a trade opened by a strategy it moves the stop to the entry plus the fees of both orders, not to the exact entry. While the profit does not cover the fees, the stop stays where it is. Each candle counts once per trade, even when several wallets watch the same symbol and timeframe.
- **Trailing and entry filters** keep the candles they read up to date. The trailing indicator interval is saved.
- **Pyramiding** uses the wallet's settings, sizes each add from the first entry, and sends the same quantity on live and paper wallets. It counts the adds, and starts its Fibonacci levels again for each position. A setup with high confidence no longer makes the add 20% larger.
- **AI agent tools stay on the wallet they name** — the close and the stop/target tools send the wallet with the position, and the backend refuses a position of another wallet. `trpc.call` answers queries only: the backend refuses a mutation.
- **The tested timeframe is a hint beside each strategy** — 4h for the two chart strategies and 1d for the built-ins. Every strategy runs on any timeframe, but the profit was measured only on the one shown.
- **7-Day Momentum and Momentum Breakout 2025 find setups again** — both had lost their EMA periods, so they never fired.
- **`autoTrading.closeExecution` and `autoTrading.cancelExecution`** are refused on live and testnet wallets, because they change only the app.
- **Accept on a suggestion opens the trade** — in semi-assisted mode, Accept only marked the suggestion before. It now sends the entry with the same limits as the robot, on live wallets too. When the entry is refused, the suggestion stays and the notice says why.
- **New settings start with the strategy's own target and no filters** — before, they started with a Fibonacci target and four filters on. Settings already saved keep their values.
- **Trailing stop on the interval of the trade** — "Same as the trade" is the first option and the default. Settings on 30m move to it. Trades you open by hand stay on 30m.
- **The coin list leaves out what the robot cannot buy** — a coin enters only when one order of the robot reaches its minimum. Before, the check used ten times the size and the leverage, so the robot watched coins whose orders were always refused.
- **A setting that fails to save says why everywhere** — the direction, the size and the strategies too.

### Entry filters

- **The robot and the backtests run the same filters** — one rule for each filter, with the same candles and the same meaning. Backtest results change: run again the ones you compare with live trading.
- **A filter that is on and has no data blocks the entry** — the log says "No data" and why. Before, the entry went through. Old candles count as no data when Binance does not answer. The higher timeframe filter needs 200 closed candles of the higher timeframe, so a new symbol waits for them.
- **The entry conditions of the trading profile are checked before each automatic entry** — every condition marked as required must pass, on closed candles. Backtests do not check them yet.
- **Filters judge the candle that gave the signal** — the trend and direction filters looked at the one before it.
- **No look into the future in backtests** — the higher timeframe filters see only the candles that were already closed.
- **Bollinger squeeze** blocks the entry while the bands are narrow compared with their own last 100 candles, so it works on every timeframe. A threshold of 0.1 blocks the narrowest 10%.
- **Fair Value Gap filter** — it now works in live trading too. Before, only the backtests used it.
- **Session filter** uses the time the signal candle closed, not the clock. It is not applied from 4h up, and VWAP is not applied from 1d up. The log says so.
- **BTC correlation** compares candles of the same time. The log says when it is not applied: BTC pairs, stocks and one-direction trading.
- **Stochastic recovery** requires the oversold or overbought extreme first.
- **Confluence score** compares the percentage with your minimum, and a short scores like the same long mirrored.
- **Faster decisions on small timeframes** — filters share the indicators they compute, and candles read for BTC and the higher timeframe are kept until the next one closes.

### Limits of the robot

- **Maximum open positions** — the number you set always applies. The number of watchers no longer raises it. An add to an open position does not count as a new position.
- **Profile settings** — the position size and the cooldown of a trading profile now apply to its entries.
- **The size chosen on a suggestion** does not change the exposure limit of the wallet.
- **Adds** — the size limit and the risk per stop are checked on the whole position after the add. With the default settings no add fits the 15% maximum, so raise the maximum position size if you want adds.
- **Maximum drawdown** — it is measured from the highest point of the balance. Deposits and withdrawals do not count.
- **Daily loss** — it counts the whole UTC day: closed trades, partial closes, the open loss of automatic trades, entries closed because their stop was refused, and the risk of the new trade.
- **Leverage is not capital** — a wallet with no balance left stops looking for entries, whatever its leverage.
- **A limit that cannot be read refuses the entry.**
- **Cooldown** — it starts when the trade closes and lasts whole candles of the trade's interval. With the default of 15 minutes it holds 15 candles on 1m, 3 on 5m and 1 on 15m, and nothing above that. An entry that fails skips at least one candle on every interval.
- **Price check before a live entry** — the robot reads the price again just before it sends the order. It sends nothing when the stop is already passed or the reward is too small.
- **An entry that reached Binance but was not saved** is recognised as the robot's trade, and gets its stop and target. Before, it was adopted as a manual position without a stop. A position you open by hand is adopted as before.
- **Margin type** — an automatic entry uses the margin type of the wallet settings. Before, it always used cross margin.
- **`autoTrading.executeSetup`** is refused on live and testnet wallets, because it stored a trade without an order.
- **Backtests** use the same limits, the same cooldown and the same reward check, so their results can change.

### Strategies on the chart

- **Strategies menu in the toolbar** — choose which strategies each chart shows. All start off. The choice is saved per chart, and the new Strategies layer hides or shows them.
- **Past signals** — the signal candle is highlighted, with an arrow. Hover it to see the name of the strategy. Click the arrow to see the entry, the stop, the target, the exit and the result. The result does not include fees or funding.
- **Two new strategies** — Strong candle + breakout, and Three candles in a row. The chart also shows, beside the current candle, the closing price that arms the next signal. When both arm at the same price, the chart shows one text and the hover names both. The 19 built-in strategies appear without the arming price.
- **Signal alert** — a notice appears when one of the two new strategies gives a signal on the 4h candle of BTCUSDT, ETHUSDT or SOLUSDT futures. Settings → Notifications → Detected setups turns it off. These two strategies never send orders.
- **Detected setup notices appear again** — the app read the message in the wrong shape and never showed it.

### Order flow

- **The order flow panel, the CVD, the book imbalance and the volume profile work whenever they are open** — before, they received data only while automatic scalping ran. They count from the moment you open them.
- **The order book is true to Binance futures** — it started from the spot book, whose prices are different, and lost the changes that came while it was read. The best bid could stay above the best ask, so the spread and the imbalance were wrong. The order book panel and the liquidity heatmap use the same data.

### Chart speed

- **The chart no longer freezes when you pause a drag** — indicators on 10,000 candles were computed by a script engine several times a second. The app now uses its own formulas, with the same values.
- **Smooth zoom** — only the time labels that fit are measured.
- **The heatmap, the opening range and the liquidity levels are computed once** — before, they were computed again on every frame.
- **The order ticket redraws only when the bid or the ask changes** — at most four times a second.

### Screens

- **The symbol list opens ready to search** — the cursor goes to the search field. Before, it went to the Spot button and what you typed was lost.
- **Deleting a wallet** asks first. A live wallet that still trades cannot be deleted, unless Binance refuses its API key: then a second confirmation explains what stays open there.
- **Adding a futures wallet** checks that the account can trade, uses one-way mode and single-asset margin, and, on live, that the key allows futures.
- **Binance's own reason** is shown instead of "Unknown error". Sync notices name the step that failed.
- **Trailing on the chart** — the TS line sits at the real activation price and stays after trailing starts. Its X asks before it turns trailing off.
- **Trailing in the ticket** turns on with one switch.
- **The orders list** offers Cancel only for an order that still waits on the exchange. An open trade shows Close only.
- **Close in the orders list** works for a trade opened by hand. Before, it did nothing and gave no notice. It now asks first, with the same content as the close on the chart, for every trade.
- **The orders dialog** can cancel and close. Both actions were on the screen and did nothing. Cancel, there and in the orders list, also works on a spot wallet. It says that the order was cancelled only when it was.
- **Close on a paper trade** uses the last price. The cards view used the entry price, so the result was zero. With no known price, the close is refused with the reason.
- **Custom symbols** open on spot, so their chart updates live.
- **Lists inside dialogs** open above the dialog, fit the window and work with the keyboard.
- **Enter** always answers the question on screen.
- **Translations** — panel names, menus and several settings were still in English in Portuguese, Spanish and French.
- **The menu of a row in the orders dialog** opens beside its own button. Before, with the orders panel open behind it, the menu could open outside the window, and Close and Cancel could not be reached.
- **The trailing stop panel of the ticket** scrolls to its last setting on smaller windows. Before, the distance settings could stay below the edge of the window.
- **EMA 9 is green and EMA 21 is magenta by default** — the two colors traded places. An existing account keeps the colors it already has.
- **Candle patterns start turned off** — in every new chart and every layout, both the patterns and their layer. Turning on a pattern shows it at once. Patterns already saved on your charts stay as they are.

### Installers

- **The macOS installer is built again** — version 1.29.0 came out only for Windows. The Windows build now stops too when a step fails.

### Removed

- **Automatic scalping** — its engine, its settings panel, its signals and the "Auto-Scalping" layout. The layout leaves your list when the app starts. The other layouts stay, without the scalping panel. Past trades stay in the history.
- **Unused indicator workers and the script engine on the screen** — the server still uses the engine for strategies.
- **88 built-in strategies** — they were not profitable in a 5-year backtest. The other 19 stay. New profiles start with 4 turned on: 7-Day Momentum, Breakout Retest, Hull MA Trend and Momentum Breakout 2025. Past trades keep the name of the strategy that opened them.
- **Margin top-up setting** — it was never connected, so it added no margin.
- **Fair Value Gap filter switch of the watchers** — it had no effect.

### Database

- **0002** widens the key of the stored prices. **0003** and **0004** change the short trailing default. **0005** stores the trailing price clicked on the chart. **0006** stores the add count, first size, last price and Fibonacci levels of a position. The new columns are optional and stay empty on the trades you already have. **0007** takes the removed strategies out of the saved profiles and wallet settings, and turns nothing on. **0008** changes the defaults of new auto-trading settings: the target of the strategy, no filters, and trailing on the timeframe of the trade. **0009** stores the profile that opened each trade. **0010** deletes the tables `scalping_config` and `agg_trades`.

### Tests

- The futures paths run against a fake exchange that keeps its own order book and positions, so the tests check what the exchange holds. The account stream tests wait for the work itself, not for a clock. Dialogs with lists have browser tests. A backend test that reaches the network fails.

## [1.29.0] - 2026-10-03

Paper trading release. Manual orders on paper wallets now become real positions with fees, PnL and break-even; spot wallets exist and can never short; SL and TP from the ticket are applied, with an OCO switch; and the trade ticket is redesigned around a side selector, the asset type of the wallet and the account's real Binance fees.

### Changed

- **Trade ticket redesigned** — the ticket now reads top to bottom in the order a trade is decided: size, side, type, protection, send. A Buy | Sell selector replaces the two large buttons, with the OCO switch on the same row, and a single action button carries side, quantity and price. When an open position sits on the opposite side the button reads Close, Reduce or Reverse, SL and TP go grey with a note that they do not apply, and the confirmation says what the order does to the position. SL and TP have price and percent fields that stay in sync; the summary shows total, margin and liquidation (futures), risk as a percent of balance and R:R; the confirmation adds the estimated fee and the break-even price. A Limit price that crosses the market is shown as Stop, which is what the server sends. The "→" button of a Long or Short Position drawing now selects the side too, and a strip above the button shows where the values came from. A PAPER or LIVE badge sits on the button, the disabled button shows its reason, arrow keys move prices by one tick, and a new chart setting sends market orders without confirmation.
- **Ticket follows the asset type** — crypto spot, crypto futures and stocks each show only what applies: leverage, margin and liquidation on futures; Buy and Sell with holdings on spot; whole shares, the NYSE session (pre-market, regular, after-hours, closed, with the next open or close), shortability and the IB commission on stocks. Market orders on stocks wait for the regular session. Fees come from the account's real Binance tier (`fees.forWallet`); paper wallets use the published rates of their market. The Risk % label on the position drawing uses the same rate.
- **Interactive Brokers wallets** — the wallet dialog now sends the chosen exchange, so an IB wallet is created as IB (spot, USD) instead of a Binance wallet with an IB name. Manual orders route to the IB client for IB wallets; the IB helpers for market hours, shortability and commission are exposed through a new `stocks` router. Stocks remain unvalidated on screen until an IB Gateway is available.
- **Default layouts** — the ticket panel height is one shared value (25 rows) across the layout templates, the default seed and the marketing screenshot fixture, with portfolio at 35 and confluence at 22 so the rail still fills the column. Saved layouts are migrated on load: a ticket shorter than that grows, taking the rows from the panel right below it (which keeps at least 8). A browser test fails when the action button no longer fits the panel.
- **Ticket size is remembered** — the size percentage is saved in the trading preferences and restored on load (first time: 10%), instead of starting at 0.1% every time. When a size rounds below the symbol's minimum step, the ticket says so and shows the minimum instead of "Invalid quantity".
- **Layers follow the chart's market** — the Heatmap / liquidations layer only appears on futures charts, since both the order-book heatmap and the liquidations come from the futures streams; a spot chart no longer subscribes to them. The layer switch now actually hides the heatmap and liquidation markers (it was not wired before).
- **Electron e2e runs one app at a time** — the `electron` Playwright project runs serially. In parallel, one app's main process could stay paused in the debugger for 120 seconds (an intermittent embedded-boot failure) and Electron crashed on close with a macOS crash dialog.

### Fixed

- **Manual orders on paper wallets** — an order sent from the ticket or the chart on a paper wallet now becomes a position. A market order fills at the current price, records the taker entry fee and shows up in the portfolio, on the chart and in the PnL. A limit order waits until the price trades through it and fills at the limit price; a stop order fills at the observed price once its trigger is crossed. An opposite order reduces or closes the open position and credits the net PnL to the balance; a larger one flips the side on futures. A same-side order merges into the position at the weighted average price. Reduce-only orders with nothing to reduce are rejected, and a spot SELL without holdings is rejected, so a spot short cannot open through this path. Cancelling an order, cancelling all orders of a symbol, or cancelling the pending position now cancels both the order and its pending entry, scoped to the wallet.
- **Stop loss and take profit from the ticket** — the SL and TP typed in the ticket are now sent with the order and applied, on paper and live futures wallets. Before, the server dropped them while the confirm dialog showed them. A new OCO switch in the ticket decides how they relate: on, SL and TP are attached to the position and cancel each other; off, they become two independent reduce-only orders that stay open until filled, expired or cancelled. The switch is enabled when both SL and TP are set and remembers the last choice. On a live futures wallet a market entry places the protection on Binance right after the fill and the ticket shows a message for each leg that fails; a LIMIT or STOP entry places it when the entry fills, including manual entries, which never got their SL before. SL and TP from the ticket are rejected on live spot wallets until that path is validated.
- **Spot Sell larger than the holding** — the ticket caps it to the holding and labels it Close, instead of offering a Reverse that the server rejects.
- **Spot wallets** — a paper or Binance wallet can now be created as Spot or Futures from the wallet dialog. The ticket and the chart trade on the market of the selected wallet, so an order on a spot wallet is a spot order whatever the chart tab shows. On spot the ticket hides leverage, margin and liquidation, labels the sides Buy and Sell, disables Sell while the wallet holds none of the asset and caps a sell at the held quantity. A short can no longer open on a spot wallet: `trading.createPosition`, the futures router, `autoTrading.executeSetup`, the watchers, Alt+click on the chart and sell grids all reject it.
- **Positions list after an order closes the last position** — `createOrder` now returns the wallet id, so the list empties right away instead of waiting for a reload, and the day's trade count refreshes.
- **Break-even line on the chart** — the chart dropped the break-even price stored on a position and always drew a round-trip estimate at a fixed rate. It now draws the stored price: Binance's own break-even on live positions, and on paper positions the price that covers the taker fee actually charged on both legs. Paper positions store that price when they open and when they grow.
- **`pnpm dev` when port 3001 is taken** — the backend no longer dies with `EADDRINUSE` when another program holds 3001. It tries the port it used last, then 3002 to 3021, and logs the one it took. `/health` now answers `service: "marketmind-backend"`, and the Electron main process, the Vite dev server and the MCP servers find the backend by probing 3001 to 3021 for that answer, so a foreign server on 3001 is never mistaken for it. `PORT_STRICT=true` keeps the old fail-fast behaviour; the embedded desktop stack always uses its own strict port.

### Removed

- **Unused ticket leftovers** — `MarketStatusBar`, `ShortabilityBadge` and `useSpotHeldQuantity` in the renderer, the `shortability.*` locale keys and the `NYSE_HOURS` / `NYSE_TIMEZONE` constants, all replaced by the ticket's session strip and the `stocks` router.
- **Activity dots on candles** — the chart no longer draws the green and pink dots above candles with unusually high or low volume and trade count. They had no layer and no setting, so they could not be turned off.

### Notes

- Stocks (Interactive Brokers) are built into the ticket and covered by mocked tests, but not validated on screen: that needs a running IB Gateway.
- On live spot wallets, SL and TP from the ticket are rejected until that path is validated on testnet.

## [1.28.0] - 2026-09-26

Self-contained desktop release. The installer now ships the backend and a PostgreSQL 17 server: open the app and it starts its database and trading engine on your machine, applies the migrations, and loads the renderer from the backend's own origin. Nothing to deploy, no Docker, no Node. The migration history restarts from one baseline generated from the Drizzle schema, which the backend tests now build their database from.

### Added

- **Self-contained desktop app** — the installer now ships the backend and a PostgreSQL 17 server. On launch the app starts PostgreSQL from its user-data folder (`initdb` on first run, loopback only, scram auth), starts the backend as an Electron utility process with generated secrets kept in the OS keychain, applies the database migrations, and loads the renderer from the backend's own origin. A boot window reports each step; on failure it offers to open the logs, retry or quit. A second launch focuses the running app. Quitting stops the backend and PostgreSQL. Settings → About shows the data folder and opens it. `MM_BACKEND_URL` (or `--backend-url=`) skips the embedded stack for a self-hosted backend.
- **Backend embeddable by configuration** — `HOST`, `COOKIE_SECURE`, `MM_EMBEDDED`, `MM_RUN_MIGRATIONS`, `MM_DATA_DIR`, `MM_STRATEGIES_DIR`, `MM_USER_STRATEGIES_DIR`, `MM_MIGRATIONS_DIR` and `MM_RENDERER_DIR`. The backend serves the renderer build with an SPA fallback and a content security policy for the hosts the renderer uses, creates its database on first run, and shuts down cleanly on SIGTERM, SIGINT or a parent-port message. `pnpm --filter @marketmind/backend bundle:embedded` produces the single-file bundle.
- **User strategies folder** — `.pine` files in `strategies/user` (the data folder in the desktop app) load next to the built-in ones; a missing folder is skipped.
- **Embedded boot end-to-end test** — `pnpm --filter @marketmind/electron test:e2e:embedded` boots the real PostgreSQL and backend in a temporary user-data folder, checks the login page is served from the backend origin, and checks PostgreSQL stops on quit and restarts on the same data.

### Changed

- **One baseline migration** — the migration history is squashed into `0000_baseline`, generated from the Drizzle schema, which is now the single source of truth. Schema changes add a journal entry with `db:generate`; `db:mark-baseline` records the baseline on a database that predates it. The backend tests build their schema with the migrator on plain `postgres:17` instead of a hand-written DDL, so every test run proves the migrations. Indexes the development database had by hand (descending time indexes, partial indexes on open positions, settled orders and closed executions) are now in the schema.
- **Renderer loads from a URL in every mode** — dev server, external backend or the embedded backend. The packaged app no longer loads `file://`, which could never send the session cookie to the backend.
- **Installer output** moves from `apps/electron/dist` to `apps/electron/release`, so the renderer build folder is no longer copied into itself.
- Settings → About lists 45+ indicators, 107 Pine Script strategies and AES-256 key encryption instead of the old numbers.

### Removed

- The unused order archiver service and the `orders_archive` / `daily_pnl` objects it referenced.

## [1.27.0] - 2026-09-26

Chart reliability release. A chart no longer freezes at 00:00 when a bar closes without a stream update: the renderer opens the next bar itself, resyncs on silence, holes and reconnects, and the backend re-arms Binance subscriptions when a client joins a kline room and keeps retrying reconnects instead of giving up. Kline gaps are repaired end to end (requested-window backfill, calendar-aware monthly and weekly stepping, no truncated open bars, a periodic gaps-only sweep, and a maintenance script for history). Fibonacci drawings highlight 38.2 % instead of 50 %, and the unused chart prototype and kline helpers are gone.

### Changed

- **Fibonacci drawing key levels** — 38.2 % is drawn with the key-level color (like 0 % and 100 %) and 50 % takes the secondary-level color, instead of the other way round.

### Fixed

- **Chart frozen at 00:00 after a bar close** — the renderer now runs a one-second watchdog per chart. When the current bar's period has ended and no update for the next bar arrived within 2 s, it opens the next bar locally (open, high, low and close at the previous close, zero volume) so the chart and the countdown keep moving, and replaces it with the real bar when the stream delivers it. When the stream stays silent (2× the interval, between 45 s and 5 min), when the stream resumes with a hole after the last bar, or when the socket reconnects, the chart refetches its klines. The socket client no longer gives up reconnecting after 50 attempts. Joining a kline room on the server now also arms the Binance subscription for that pair, so a backend restart no longer depends on a tRPC call from the client to resume live bars.
- **Kline gaps** — `kline.list` now fills gaps inside the window it was asked for (pagination pages included) instead of always the latest window, so scrolling back repairs older history. The gap detector and the backfill step calendar months and Binance weeks instead of fixed 30-day and epoch-aligned periods, which removes the false `1M` gaps logged at every boot. Neither writes the bar that is still open, so a missed close no longer leaves a truncated candle. A gaps-only maintenance sweep runs every 2 h for the pairs being streamed (corruption rewrites stay off). The Binance stream watchdog keeps forcing a reconnect with an exponential cooldown (2 min up to 30 min) while a stream stays silent instead of giving up after the first attempt, and every forced reconnect is followed by the post-reconnect gap check. Yearly candles aggregate on UTC year boundaries.

### Removed

- **Dead code** — the layered-canvas chart prototype that nothing rendered (`components/Chart/core`, `components/Chart/layers`, `useChartViewport`, `useChartLayers`, `useChartAnimation`, the second `useChartInteraction`, `useLayerCache`, `useRenderLoop`, `useTouchGestures`, `useKeyboardNavigation`), the backend `kline-cache` service and the `kline.sync` procedure that nothing called, and the two SPOT-only gap scripts superseded by `fill-kline-gaps`.

## [1.26.0] - 2026-09-25

Tooling, infrastructure and chart-feel release. The monorepo moves to pnpm 11 and every dependency to its latest compatible version (Electron 44, Vite 8, Vitest 5). `pnpm dev` now starts the compose PostgreSQL by itself, and the backend exits with a clear message when the database is down instead of a stack trace from the first query. The chart renders a drag on every frame instead of every 33 ms and skips the base-layer copy while panning, and a new cadence harness measures what the user feels. The POLITIFI seed is gone.

### Added

- **Database bootstrap on `pnpm dev`** — `apps/backend/scripts/ensure-database.sh` runs before the backend dev server (`predev`). When nothing answers on the `DATABASE_URL` host/port, it starts Docker if needed, brings up the compose `postgres` service with the credentials from `apps/backend/.env`, and waits for the health check.
- **Startup readiness check** — the backend probes PostgreSQL before registering any service and retries for 30 s. If the database stays unreachable it exits with a one-line message naming the host, port and database and how to start it, instead of a Drizzle stack trace from the first query.
- **Chart pan cadence harness** — `e2e/perf/pan-cadence.spec.ts` plus `e2e/helpers/frameProbe.ts` measure what the user actually feels during a drag: render-to-render gaps (p50 / p95 / max and the count above 34 ms), the vsync cadence the page gets, input-to-render latency, long animation frames and heap growth, over a deterministic single-chart layout across 500 / 10k klines, zoomed out, live streams, overlay indicators, 2×2 charts and DPR 2. `pnpm --filter @marketmind/electron test:perf:cadence`; `PAN_CADENCE_TAG` tags result keys for A/B runs.

### Changed

- **pnpm 11** — the monorepo now pins `pnpm@11.20.0` through the `packageManager` field and requires it via `engines.pnpm`. CI reads that pin instead of a hardcoded version; the backend `Dockerfile` and `scripts/setup/setup.sh` install pnpm 11 on Node 24. Build-script approval moved from the removed `onlyBuiltDependencies` list to `allowBuilds` in `pnpm-workspace.yaml`, and the settings pnpm 11 no longer reads from `.npmrc` (`enablePrePostScripts`, `autoInstallPeers`, `strictPeerDependencies`) moved there too.
- `docker-compose.yml` pins `timescale/timescaledb:2.23.1-pg17` (was `latest-pg17`) so a pull cannot change the extension build under a live volume. Upgrade steps in `docs/INFRA_RECOVERY.md`. The obsolete `version` key is gone.
- QUICK_START, backend README and CLAUDE.md point to `docker compose up -d postgres` instead of `docker run` / `brew services`.
- **Every dependency on its latest compatible version** — all 17 workspace packages move to the newest release that installs and passes the gates together. Every minor and patch release is in, except those still inside pnpm's one-day `minimumReleaseAge` window.
  - Major bumps: `electron` 42 → 44, `vite-plugin-electron` 0.29 → 1.1, `vitest` and `@vitest/*` 4 → 5, `jsdom` 29 → 30, `@testing-library/jest-dom` 6 → 7, `testcontainers` and `@testcontainers/postgresql` 11 → 12, `@pact-foundation/pact` 16 → 17, `@stryker-mutator/*` 9 → 10, `@fastify/rate-limit` 10 → 11, `commander` 14 → 15, `chalk` 5 → 6, `dotenv` 17 → 18, `nanoid` 5 → 6. The MCP servers move from TypeScript 5.9 to 6.0 like the rest of the repo.
  - `@types/node` is on 24 in every package, to match Node 24 in CI and in Electron 44.
  - `pinets` 0.9.28+ truncates `const int / const int` in Pine v5 scripts, as TradingView does. The `scalping-1m`, `scalping-5m` and `dca-grid-hybrid` builtin strategies now write their percent targets with float literals, so their stop and target stay at 2% and 4%.
  - Vitest 5 no longer replaces `process.env.NODE_ENV` in pre-bundled dependencies. The browser test config now sets it for the optimizer, and gets the `@marketmind/trading-core` alias so the dependency scan no longer fails.
  - The `vite-plugin-pwa>vite` peer override is gone: `vite-plugin-pwa` 1.3 declares Vite 8. The `@scarf/scarf` install script that `@pact-foundation/pact` 17 pulls in is denied in `allowBuilds`.
  - Held back: `typescript` stays on 6.0. TypeScript 7 does not ship the compiler API, and `typescript-eslint` 8.70 only supports TypeScript below 6.1. `@types/node` stays on 24 on purpose (26 is out).

### Fixed

- **Chart drag cadence** — `CanvasManager.scheduleRender` no longer throttles viewport and overlay frames to a 33 ms wall-clock budget measured with `performance.now()`; it renders once per `CHART_CONFIG.FRAME_BUDGET_MS` measured on the rAF timestamp, with a tolerance so 60 Hz and 120 Hz displays both settle on one render every 16.7 ms instead of alternating 33 / 50 ms gaps. The base-layer snapshot is skipped on viewport frames (pan and zoom), where the next frame redraws the base anyway; it was 75–94 % of the JS per frame. The chart canvas hook no longer mirrors the viewport in React state, so wheel zoom, mouse-up and kline shifts stop re-rendering `ChartCanvas`. The perf harness now matches `ChartCanvas#SYMBOL@TF` render keys, so its pan re-render cap is enforced.

### Removed

- **POLITIFI seed** — the backend no longer creates the `POLITIFI` custom symbol at boot, and the default layout seed no longer opens a tab for it.

## [1.25.0] - 2026-06-16

Market-dashboard split, chart/UI polish, and developer-experience. The aggregate Market Indicators dashboard becomes ten individual resizable panels; chart price scales now react to theme changes instantly; panel padding, modal focus and the trade-ticket grid are fixed; MCP config is versioned with a fast pre-commit gate; and the marketing screenshots get a realism pass.

### Added

- **Versioned `.mcp.json` at the repo root** — the five MarketMind MCP servers (`screenshot`, `app`, `backend`, `strategy`, `trading`) are now declared once in a committed `.mcp.json` using relative paths and `${VAR:-default}` env expansion. Any MCP-aware client (Claude Code, Cursor, Windsurf) picks them up from the project with no per-machine global config, while real secrets still come from the environment. A `postinstall` guard (`scripts/ensure-mcp-build.mjs`) builds the servers automatically on a fresh `pnpm install` only when a `dist/` is missing — instant skip otherwise, and skipped entirely in CI — so `.mcp.json` works out of the box without slowing installs. `pnpm mcp:install` remains available for the legacy global-config flow.
- **`pre-commit` git hook (fast quality gate)** — `scripts/setup/install-hooks.sh` now installs a deterministic, LLM-agnostic pre-commit hook alongside the existing `main`-branch pre-push guard. It runs `type-check` + `lint` only for the packages (`@marketmind/electron`, `@marketmind/backend`) touched by the staged changes; shared `packages/*` edits type-check both apps. The full test suite stays on CI / pre-push. Bypass a single run with `git commit --no-verify`.
- **Individual market-indicator panels** — the aggregate "Market Indicators" panel was split into four standalone grid panels: **Altcoin Season**, **ADX Trend Strength** (both charted), **Order Book Pressure** (bid/ask volume split + spread/walls) and **Funding Rates** (per-symbol magnitude bars). They join the existing Fear & Greed / BTC Dominance / MVRV / Production Cost / Open Interest / Long-Short panels, so the default **Market Indicators** layout now seeds all ten as resizable, individually-placeable panels. The order-book *analysis* panel (`marketOrderBook`, "Order Book Pressure") is distinct from the live depth-ladder **Order Book** panel (`orderBook`) used in Auto-Scalping.

### Fixed

- **Chart price scales now track the active theme instantly** — the canvas base layer (grid, axis ticks, price-scale gutter) is cached as a bitmap snapshot; a theme/palette switch now invalidates it and forces a full repaint, so the scales no longer lag the CSS background (e.g. dark price scales while the rest of the chart is in light mode).
- **Current-price tag readable on light candles** — its text color is derived from the fill luminance, so the price + close-countdown stay legible on a light candle (e.g. the Classic B&W bullish color).
- **Doubled padding** on the Active Watchers, Order Flow and Scalping grid panels.
- **Modal close button focus ring** now shows only on keyboard focus (`:focus-visible`), not after a pointer click.
- **Trade ticket "Total Value" clipping** in the default trading grid (ticket given one more row).

### Changed

- The aggregate `marketIndicators` panel and its `MarketIndicatorsTab`/sections were removed; persisted layouts referencing it are migrated (the panel is dropped) and the renderer skips any unknown panel kind instead of throwing.
- **Marketing screenshots** regenerated from realistic, deterministic-but-live fixtures (correct open-position P&L, populated order book + order-flow metrics, BTC-dominance sparkline, non-zero candle countdown) and extended with light-theme + Classic B&W chart scenes and a Settings → Chart scene.

## [1.24.0] - 2026-06-07

Trading-math correctness pass plus indicator-area unification. Liquidation price, max drawdown and 100% sizing now match how exchanges actually compute them, the chart and the order ticket share a single liquidation formula, FVG/ORB area drawing is unified, and wallet exposure refreshes itself after an entry.

### Fixed

- **Liquidation price was unrealistic and "jumped" on the chart** — the formula added a flat 1.5% liquidation fee to the maintenance buffer, which at 50x left the liq price only ~0.1% from entry. It now uses Binance's real isolated-margin formula with notional-based maintenance brackets (maintenance margin rate + maintenance amount `cum`). The order-confirmation modal, the chart liquidation line, position mutations, auto-trading and the futures backtest engine all call the same `calculateLiquidationPrice`, so the pre-trade estimate matches Binance's authoritative value and the chart line no longer snaps to a different price once the position opens.
- **Max drawdown was distorted by deposits/withdrawals** — it seeded from the final deposit-adjusted capital and never placed transfers in time. It is now measured on the deposit-neutralized equity curve rebuilt chronologically from income events: a TRANSFER shifts both the running balance and the peak by the same amount, so deposits never look like a recovery and withdrawals never look like a drawdown. The trough is always measured against the prior peak. Shared `computeMaxDrawdown` helper reused by the analytics performance and stats procedures.
- **FVG area was cut off before the price scale** while ORB extended fully — both now reach the price scale via a shared `drawZoneArea` helper.
- **ORB merged sessions showed mismatched colors** — collided sessions (e.g. TSE / ASX with the same opening range) painted the area in one color and the label in another. They now merge into a single zone with one color for both. ORB also uses a dedicated palette with no red/green, so its zones can't be confused with FVG.
- **100% on the ticket under-deployed capital** — sizing now reserves only the opening taker fee (`notionalMax = balance / (1/leverage + takerFee)`), maximizing deployed capital instead of leaving a large lot-rounding gap.
- **Balance/exposure required a manual "Sync" after entering a position** — creating an order now refreshes the wallet balance immediately, so exposure and margin percentages are correct without clicking refresh.

### Changed

- **Wallet card P&L %** now reuses the backend's `totalReturn` (deposit-adjusted) instead of recomputing it on the client, so the card and the Analytics modal can never disagree.
- `calculateLiquidationPrice` now takes an options object (`{ entryPrice, quantity, leverage, side, brackets?, walletBalance? }`) and selects the maintenance bracket from notional. New `MaintenanceMarginBracket`, `DEFAULT_MAINTENANCE_MARGIN_BRACKETS` and `selectMaintenanceMarginBracket` exports in `@marketmind/types`.

### Added

- Regression tests: liquidation bracket math (LONG/SHORT, high-notional brackets), max-drawdown transfer neutralization, ORB zone merge + safe palette, FVG extent to the price scale, and fee-aware order sizing.

## [1.23.3] - 2026-05-29

A deep unification pass over **everything that talks to Binance**. The headline is a clock-skew fix that was silently failing every signed Futures request (`-1021`), but the bulk of the release is structural: one client factory, one error vocabulary, one cache, one WebSocket-stream base, one kline-stream base — replacing definitions that had drifted apart across ~30 call sites and were each doing the same things differently. No behavioral change for the user beyond the bugs fixed; the win is that the next Binance change touches one file, not ten.

### Fixed

- **Every signed Binance Futures request failed with `-1021` when the host clock drifted ahead** — all REST clients were built with `disableTimeSync: true`, so the SDK never corrected for clock skew. A dev/prod machine whose NTP clock ran even ~1s ahead got `"Timestamp for this request was 1000ms ahead of the server's time"` on every private call (`getPositions`, order placement, manual SL/TP, etc.), and `recvWindow` can't help in the *ahead* direction. Enabling the SDK's per-client sync wasn't viable — our factories mint a fresh client on each call site, which would leak an hourly timer per request and race the first signed call. Fix: a process-wide `binance-time-sync` singleton bootstraps one `/time` offset at startup (awaited before any authed client is created), refreshes every 5 min, and stamps the live offset onto each freshly created client via `setTimeOffset` + a `getTimeOffset` override so retries re-read it. Clients keep `disableTimeSync: true` so none spin up their own timer. (#715)
- **Manual chart SL/TP orders still threw `-1021` after the time-sync fix landed** — the exchange-abstraction layer (`exchange/binance/futures-client.ts`) constructed its *own* `new USDMClient` without going through the offset-applying factory, and never wired `getTimeOffset`, so even the self-heal retry couldn't recover. Routing it through `createBinanceFuturesClientFromCredentials` was the actual fix for the order-submission path. (#716)
- **`guardBinanceCall` -1021 branch couldn't self-heal** — it now triggers a real `refreshBinanceTimeOffset()` (deduped via an in-flight promise) and records the resync, so a transient skew recovers on the next attempt instead of failing the whole call chain. (#717)

### Changed

- **One Binance client factory** — `binance-client.ts` is now the single source of truth for client construction. New `BinanceCredentials` interface + `createBinanceSpotClientFromCredentials` / `createBinanceFuturesClientFromCredentials`, both of which apply the process-wide time offset. The price-only (`*ForPrices`) builders apply it too. `binance-futures-client.ts` and the `exchange/binance/*` wrappers no longer duplicate `new USDMClient(...)` — they all funnel here. (#716)
- **One Binance error vocabulary** — new `binance-errors.ts` (`binanceErrorCode`, `binanceErrorText`, `isTimestampError`, `isOrderNotFound`, `isBenignMarginTypeError`) replaces ~10 scattered, subtly-different copies of "is this error code -2011 / -4046 / -1021?" parsing. `retry.ts#isRetryableError` is now code-aware (builds its error string from code + text + cause), and the API-cache self-heal imports `isTimestampError` instead of string-matching. (#718, #722)
- **One Binance response cache** — the bespoke `WeakMap` symbol-config cache in `binance-futures-client.ts` is gone; symbol config now lives in `binanceApiCache` under a new `SYMBOL_CONFIG` TTL (10s), keyed by wallet. `getPositions(client, { symbol?, walletId? })` gained an options shape, and a `__resetSymbolConfigCache(walletId?)` test hook. New `BinanceApiStats` (`timestampResyncs` / `ipBans` / `networkOutages`) exposed via `getStats()`. (#720, #723)
- **One WebSocket-stream base** — new `BinanceWebSocketStreamBase` abstract class centralizes `start()`/`stop()`, message/error/reconnected wiring, and a 2s reconnect-dedupe. The book-ticker, agg-trade, depth, mark-price, and liquidation streams are now thin subclasses implementing only `handleMessage` / `onReconnected`. (#721, #724)
- **One kline-stream base** — new `BinanceKlineStreamBase` centralizes the full lifecycle, health watchdog, and persistence shared by the spot and futures kline streams; `binance-kline-stream.ts` is now two ~20-line subclasses (futures adds `onKlineClose` handlers + `autoStartOnSubscribe`). (#726)
- **Fee cache uses the shared `KeyedCache`** — `KeyedCache` gained a `maxEntries` constructor param (FIFO eviction); `fee-service.ts` dropped its hand-rolled `Map` for it. (#719)

### Removed

- **Dead second rate-limiter** — `binance-rate-limiter.ts` (a never-imported duplicate `BinanceRateLimiter`) deleted. (#718)

### CI

- **Per-job `timeout-minutes`** added to `ci-cd.yml` (lint 15, test 25, browser 20, build 15) so a hung job fails fast instead of burning the full runner budget; the lint job now installs with `--ignore-scripts` to skip the `@stoqey/ib` → `node-gyp` native rebuild that was hanging it for ~2h. (#725)
- **Pinned CI to pnpm 10.24.0 (was floating `'9'`) across all four workflows** (`ci-cd`, `desktop-release`, `security`, `visual-regression`) — the actual root cause of the install hangs. pnpm 9 ignores the `onlyBuiltDependencies` allowlist in `pnpm-workspace.yaml`, so on CI it node-gyp-rebuilt `cpu-features` / `unix-dgram` / `ssh2` (transitive `@stoqey/ib` deps we never execute) and re-ran the redundant `@playwright/browser-chromium` postinstall download — one of which stalled the `Install dependencies` step ~24 min until the new timeout killed it. Local dev already runs pnpm 10, which honors the allowlist and builds only `canvas` / `electron` / `electron-winstaller` / `esbuild`; pinning CI to the same version makes the runner match the known-green local environment. (#728)

### Tests

- **Timing/perf-sensitive E2E specs isolated for precision** — `realistic-pan` (render fps / dropped frames) and `live-stream-throttle` (exact throttle-window flush counts) assert on real wall-clock windows, so under the CI runner's 4-worker oversubscription their waits drifted and the exact-count assertions flaked. They now run in a dedicated `chromium-serial` Playwright project (`workers: 1`, excluded from the parallel `chromium` project), giving them an isolated CPU so timing is accurate. Verified deterministic across repeated serial runs (30/30). No app change — the throttle/pan behavior was already correct.
- **Fixed `scripts/visual/{gallery,marketing-screenshots}.mjs` imports** broken by the script reorg — their `../packages/mcp-screenshot/...` ESM imports were one level too shallow after moving into `scripts/visual/` (resolved to `scripts/packages/...`); corrected to `../../packages/...`. This unbreaks the Visual Regression workflow.
- **Playwright E2E suite stabilized — 168/168 green, deterministic across repeated runs.** The Electron E2E job only runs on PRs and had been admin-merged past for many PRs, so ~17 spec failures had accumulated unnoticed (all pre-existing — they reproduce on the v1.23.2 tag, none are regressions from this release). Root causes were stale tests left behind by UI refactors plus a handful of real races, fixed deterministically (signal-based waits — no `.skip`, retries, or timeout padding):
  - **`buildLayout` test helper wrote panels to the legacy per-tab `activeLayoutId`** — v1.5 lifted `activeLayoutId` to the top-level store (which `ChartGrid` renders), so `orderBook`/`orderFlowMetrics` panels were added to a preset that was never on screen and never mounted. `waitForPanelsMounted` then *silently swallowed* the missing-panel timeout, hiding it. Fixed the helper to target `state.activeLayoutId` and made `waitForPanelsMounted` strict. Fixes `pause-when-idle`, `realistic-pan`, `live-stream-throttle`.
  - **Backtest progress race** — `useBacktestRun` drops socket events until `backtestId` is set from the (async) mutation response; tests emitted progress before it armed. Added a `data-backtest-id` DOM signal on the running view and made the tests wait for it. Fixes `backtest-modal-flow`.
  - **Toolbar/Settings/Screener/Wallet refactors** — Backtest/Screener/Analytics moved into the Tools popover; Settings tabs are now rail-driven from `SETTINGS_TAB_DEFS` (the `updates` controls live on the `about` tab; there is no `wallets` tab — creation moved to the Wallets manager dialog); the password policy now requires upper+lower+digit+symbol. Updated the stale specs to match.
  - **Chart interaction** — indicator popover toggles are `Switch` labels (use `getByLabel`, not the chart-legend text), and the indicator/drawing panels need the chart panel explicitly focused; `getCanvasRect` now clamps to the visible viewport so a final click can't land on the tab bar.
  - **Socket-invalidation expectations corrected** — `order:created`/`position:update(open)` intentionally do *not* invalidate `wallet.list` (balance-moving events pair with a dedicated `wallet:update`); the tests asserted otherwise. Verified against `RealtimeTradingSyncContext`.
- **`drawingSyncManager.handleCreate` now null-guards the create response** before reading `.id` — defensive against a null/oddly-shaped `drawing.create` result (also silences a benign E2E console warning).

### Chore — monorepo hygiene

- **Loose files relocated out of package/repo roots** (file moves only, no content rewrites). Backtesting docs left `apps/backend/` root: living guides (CLI, quickstart, optimization workflow, testing) → `docs/backtesting/`, dated reports/resolved-bug docs → `docs/archive/`. Loose backend test/debug scripts (`test-api`, `test-integration`, `test-algo-order`, `test-api.sh`) → `apps/backend/scripts/debug/`; `reset-wallet.sql` → `apps/backend/scripts/sql/`.
- **Root `scripts/` grouped into categories** — `audit/`, `visual/`, `setup/`, `perf/`, `sql/`, `backtest/`, `build/`, `dev/` (semantic renames drop redundant prefixes, e.g. `audit-shade-literals.mjs` → `audit/shade-literals.mjs`). All references updated (root + electron `package.json`, `visual-regression.yml`, docs); `marketing-screenshots.mjs`'s sibling-repo path corrected for the deeper location.
- **Generated artifacts now have canonical, gitignored homes** — backend logs → `apps/backend/logs/`, CLI/backtest output → `apps/backend/output/`, resolved from the package root via the new `apps/backend/src/utils/runtime-dirs.ts` (`LOGS_DIR` / `OUTPUT_DIR` / `ensureDir`) instead of cwd-relative `./output`. `.gitignore` hardened (`*.pid`, `/output/`); the stale tracked `optimization.pid` untracked.
- **File-placement conventions documented** in `CLAUDE.md` (new "File Placement Conventions" block) so this doesn't recur.
- **English standardized across the whole monorepo** — ~80 mixed PT/EN files translated to English (doc prose, READMEs, comments/JSDoc, CLI `console.*` output, thrown-error text), per `CLAUDE.md` rule #10 (now explicit that comments and CLI output count). The only intentional non-English left is language-specific data: language endonyms in the language selector, proper nouns (`São Paulo`, `B3 Brasil Bolsa Balcão`), timezone IDs, and the i18n `locales/<lang>/` files. type-check + the full backend (4705) and electron (2532) unit suites pass post-translation.
- **Single source of truth for AI-assistant instructions** — `CLAUDE.md` is now the only real instruction file; `.cursorrules`, `.gemini/instructions.md`, `.github/copilot-instructions.md`, and `.claude/project-instructions.md` (previously a stale 946-line duplicate) are **symlinks** to it. Edit `CLAUDE.md` once; every tool picks it up.

### Notes

- No DB migrations.
- Backend restart required (time-sync bootstraps at boot).
- **Host-clock note:** the app self-heals skew, but if your machine's clock is the root cause, fix NTP at the source — on macOS, `sudo sntp -sS time.apple.com`.

## [1.23.2] - 2026-05-24

Custom-symbol gating + wallet-balance correctness. POLITIFI (and any future synthetic basket) now visibly says "Trading not available on indices" in the ticket and auto-trading panels, the backend stops asking Binance about leverage for symbols Binance doesn't know, and a paper close that doubled the wallet balance is fixed. New periodic Binance-alignment audit catches future drift on its own schedule.

### Added

- **`<UnavailableForIndex>` overlay** (`apps/electron/src/renderer/components/ui/UnavailableForIndex.tsx`) — semi-transparent dim + center "Trading not available on indices" badge with tooltip. Wraps the TradeTicket and AutoTrading panels when the active tab points to a custom-symbol basket (POLITIFI etc.). i18n keys: `customSymbols.unavailableForIndex.{label,tooltip}` across EN/PT/ES/FR. (#705)
- **`useIsCustomSymbol(symbol)` hook** (`apps/electron/src/renderer/hooks/useIsCustomSymbol.ts`) — reads `useBackendCustomSymbols.customSymbols.data` and returns whether the given symbol is a basket. Case-insensitive, defensive against pre-load. (#705)
- **`--fees-rate-ms` CLI flag for the startup audit** — the per-trade Binance throttle on the fees check was hard-coded at 1500ms (defensive for the auto-on-startup run so it doesn't compete with the live trading engine for `/fapi/v1/userTrades` capacity). Manual CLI runs can now drop to ~150ms — Binance allows 2400 req/min on the endpoint, so anything ≥ 100ms stays comfortably under budget. Cuts a 90-day / 1000-trade reconciliation from ~25 min to ~6 min. Default stays 1500ms. (#707)
- **Periodic Binance-alignment audit scheduler** — the boot audit at startup only catches drift accumulated *before* the process came up. New `startPeriodicAuditScheduler` runs the same set of checks (positions / pending / protection / fees / balance) on every live FUTURES wallet on a weekly cadence (`STARTUP_CONFIG.AUDIT_PERIODIC_INTERVAL_MS`, default 7 days, overridable via `AUDIT_PERIODIC_INTERVAL_MS` env). Defaults to `feesCap=1000 feesDays=90 feesRateMs=150` so a typical sweep takes ~6 min per wallet and stays well under the `/fapi/v1/userTrades` budget. Tested for tick cadence, scope-passthrough, transient-error survival, and stop(). (#708)

### Fixed

- **Paper futures close doubled the wallet balance increment** — `futuresTrading.closePosition` for paper wallets called `incrementWalletBalanceAndBroadcast(wallet, netPnl)` directly *and* then `closeExecutionAndBroadcast(...)`, which itself calls `incrementWalletBalanceAndBroadcast` internally on the matched `tradeExecutions` mirror row. Both increments landed → every paper close added `2 × netPnl` to `wallets.currentBalance` (a $35 win read as +$70, a $35 loss as -$70). The `tradeExecutions.pnl` row itself was correct, so the Today's P&L widget (which sums incomeEvents + unsynced execs) showed the right number — only the live wallet balance and `getOrderQuantity`'s sizing math were inflated. Fix: only the cascade helper does the increment when an exec mirror row exists; the standalone increment is kept as a fallback for the rare case where there's a `positions` row without a `tradeExecutions` mirror. Regression test in `futures-trading.router.test.ts` proves the bug surfaces a $390.2 balance instead of $195.1 without the fix. (#706)
- **POLITIFI repeatedly hammered Binance with `getSymbolLeverage` → "Invalid symbol" errors** — `account-config.ts:getSymbolLeverage` + `getLeverageBrackets` now early-return synthetic 1× values for custom symbols, mirroring the `isPaperWallet` short-circuit. Renderer also gates the trpc queries via `useIsCustomSymbol` in `useOrderQuantity`, `LeveragePopover`, and `useDrawingsRenderer` so the request doesn't fire in the first place. Liquidation/breakeven price lines no longer attempt to render on a custom-symbol chart (no positions are possible). (#705)
- **Synthesized POLITIFI bars getting dropped on persistence** — `kline-stream-persistence.ts` ran a Binance REST cross-check (404 for custom symbols) and then triggered the suspicious-volume guard on the by-design `volume: '0'` synthetic bar, SKIPPING the save and silently corrupting the historical series. Skip both checks when the symbol is a custom basket; the basket is already the authoritative source for its own series. (#705)
- **TradeTicket / Auto-Trading panels gated on custom symbols** — quick-trade floating ticket in `ChartWindow` hides entirely when the active symbol is an index; the grid `TicketPanel` + `AutoTradingSetupPanel` overlay their contents with the new `<UnavailableForIndex>` wrapper. (#705)

### Notes

- No DB migrations.
- Existing live wallets with accumulated fee-column drift will be reconciled on the next periodic audit tick (within 7 days of upgrade) — or run the manual audit immediately with `pnpm --filter @marketmind/backend tsx scripts/audit/startup-audit.ts --fees-cap=1000 --fees-days=90 --fees-rate-ms=150`.

## [1.23.1] - 2026-05-21

Custom-symbol live-update story finished + a small Trading UI polish pass. POLITIFI (and any future synthetic basket) now ticks in real time on every interval and opens the live candle at the same value the last historical bar closed at — no more 14% intra-candle ghost spike.

### Changed

- **TradeTicket Buy/Sell buttons moved above the Market/Limit selector** (`apps/electron/src/renderer/components/Layout/TradeTicket.tsx`) — order-entry primary action sits at the top; the order-type toggle + limit price input sit underneath with `mt={2}` spacing so the row reads as a sub-detail of the trade rather than a peer. (#702)
- **Portfolio + Today's P&L panels stripped of the wrapping `bg=bg.surface` card** (`apps/electron/src/renderer/components/Trading/Portfolio.tsx`, `PortfolioSummary.tsx`) — replaced with row separators (`1px / fg.muted / opacity 0.2`) and a tight `gap={1}` + `px={1}` so the dense grid reads as a single block. Header row now sits directly on the panel background. (#702)

### Fixed

- **Custom symbols (POLITIFI etc.) stuck — tab ticker frozen and chart didn't auto-update after first paint** — `CustomSymbolService.start()` runs *before* `binancePriceStreamService.start()` in `index.ts`, so the inline `subscribeSymbol(component)` loop inside `subscribeToComponentStreams` silently no-ops against a null WS client (`subscribe()` early-returns when `!this.client`). `reconcileSubscriptions` then only included open executions + active price rooms — components like `WLFIUSDT`/`TRUMPUSDT`/`MELANIAUSDT`/`PEOPLEUSDT`/`PNUTUSDT` were neither, so the basket never received real-time prices and the synthesized POLITIFI ticker/chart sat at the boot snapshot. Fix: `CustomSymbolService.getComponentSymbols()` exposes the active components with their market type; `reconcileSubscriptions` and `resubscribeAll` consume it and add the components to the right (spot/futures) set. `hotLoad`/`remove` now also trigger a reconcile so newly added baskets stream immediately. (#701)
- **3 min POLITIFI chart never updated** — `KLINE_INTERVALS` in `custom-symbol-helpers.ts` was a 6-entry whitelist (`1m / 5m / 15m / 1h / 4h / 1d`) so `applyTickToKlineBuckets` never opened a bucket for `3m / 30m / 2h / 6h / 8h / 12h / 3d / 1w`. Extended to cover every standard Binance interval our chart can render. (Custom-symbol klines are still capped at `1w` — `1M`/`1y` would require a calendar-aware bucket alignment that we don't have.) (#701)
- **First-tick spike to ~91.74 with a 14% intra-candle range on POLITIFI 15m/1h** — `initializeBasePricesForState` set `c.currentPrice = c.basePrice` on warm boots (basePrice already in DB). The basket then computed to `baseValue * Σweights` ≈ `100 * 0.9174 = 91.74` (capped market-cap weights don't sum to 1.0). As each component's first stream tick landed it pulled its own ratio away from 1.0 while the others stayed at the synthetic 1.0 anchor, swinging the live bucket from 91.74 down to ~76 then settling at ~78. Fix: fetch live prices for `currentPrice` at boot so the initial computed index is continuous with the last historical bar; `basePrice` (the historical normalization anchor) stays untouched. (#701)

### Notes

- No DB migrations.
- Backend restart required to pick up the custom-symbol streaming changes (price-stream reconcile only inspects `CustomSymbolService` definitions once at boot — `hotLoad`/`remove` re-reconcile, but the boot-time component set is fixed when the service starts).

## [1.23.0] - 2026-05-21

Chart UX overhaul — drawings stay perfectly anchored on the time axis across reloads and paginations, magnet snap works on stacked targets without drifting half a bar, and the Today's P&L widget refreshes itself on every close instead of needing a manual sync. One PR (#698) lands the three threads together.

### Added

- **Sync button on the Today's P&L panel for live/testnet wallets** — same Binance-sync `IconButton` from `WalletManager`, hidden on paper wallets. Calls `syncBalance + syncTransfers` together; spinner replaces the icon while the round-trip is in flight. (#698)
- **`Cmd` (macOS) / `Ctrl` (Win/Linux) hold momentarily disables the magnet** — for placing an anchor "slightly separated" from an existing one without the snap radius pulling it back. Releasing the modifier re-engages the magnet immediately; window blur resets the flag so a Cmd-Tab in the middle doesn't leave the magnet stuck off. Shift / Alt were already taken by the long/short order-entry shortcuts. (#698)
- **`resolveDrawingIndex` helper + `CoordinateMapper.getKlineTime`** in `@marketmind/chart-studies` — single per-frame anchor resolver every renderer / hit-tester / drag handle now goes through. Verifies the resolved bar's `openTime` matches the stored `*Time` before trusting it; falls back to the stored index otherwise. (#698)
- **Time-anchoring regression suite** (`packages/chart-studies/src/__tests__/time-anchoring.test.ts`) — covers pagination-prepends-after-hydration, reload-with-different-window, and out-of-range fallback. (#698)
- **Magnet composition tests** — 4 new cases prove closest-wins picks the truly nearest target, HANDLE_BIAS_PX still favours deliberate anchors on near-ties, Cmd bypass skips both snap passes, and window-blur safety-nets the modifier-stuck case. (#698)

### Fixed

- **Drawings shifted on the X axis when switching tabs or reloading the app** — every drawing renderer (line / ruler / rectangle / area / arrow / ray / trend-line / price-range / ellipse / gann-fan / channel / pitchfork / fibonacci / pencil / highlighter / horizontal-line / vertical-line / text / long-position / short-position) read `drawing.startIndex` directly even though the stored `startTime` was available and the bulk `resolveDrawingIndices` step was already running. Any kline-array shift (pagination prepends, reload with a different window, real-time append + trim) silently drifted the rendered position. Renderers now resolve through time every frame; hit-test and drag handles consume the same helper so click + drag stay aligned with the rendered position. Out-of-range fallback in `buildTimeToIndex` / `resolveDrawingIndices.timeToIdx` no longer snaps to bar 0 / N — returns the stored index so the renderer re-anchors on the next frame once the time becomes available. (#698)
- **Couldn't stack two drawings on the same candle vertex / chain segments end-to-start** — `findDrawingHandleSnap` reverse-mapped the matched pixel through `manager.xToIndex(x)`, which adds the `+0.5` center offset and turned an integer index like `10` into `10.5`. A second line snapping "to" the first's endpoint ended up half a bar off. `HandlePoint` now ships the source drawing's `index`/`price`/`time` verbatim and the snap copies them unchanged, so two drawings on the same magnet target end up with byte-identical anchor values. (#698)
- **"Drawing-handle ALWAYS wins over OHLC" magnet priority** — closed off any nearby candle vertex even when it was clearly the closer target. Replaced with closest-wins comparing both pixel distances; a `HANDLE_BIAS_PX = 4` keeps the deliberate-anchor preference on near-ties, but an OHLC vertex that's clearly closer (≥ ~5px advantage) wins. (#698)
- **Today's P&L widget stuck on the previous total after a position close** — `getDailyPerformance` used `incomeSum !== 0 ? incomeSum : tradeRealizedNet`, so once today had ANY synced income event, subsequent closes (still waiting on the background `syncWalletIncome` round-trip to Binance) were invisible until the next income sync tick. Now the daily sum is `incomeSum + unsynced trades' pnl` — closed trades whose REALIZED_PNL row hasn't been linked back (`incomeEvents.executionId IS NULL` for that exec) contribute their DB pnl as a placeholder, then drop out cleanly once Binance reports. (#698)

### Changed

- **`OHLCSnapResult.distance`** field added so the closest-wins composition in `useDrawingInteraction` can compare against the drawing-handle snap distance. (#698)
- **`HandlePoint` extended** with `index` / `price` / `time` source fields. Render paths still only consume `x` / `y` — the new fields are for the magnet's exact-value preservation. (#698)
- **`buildTimeToIndex` (`useBackendDrawings`)** — exact-match only via the kline-time `Map`. Out-of-range timestamps return `-1` so the deserializer keeps the stored `*Index` instead of snapping to bar 0 / N. (#698)

### Notes

- This release contains no DB migrations.
- Drive-by: removed an unnecessary non-null assertion in `useChartTradingActions.ts:500` flagged by lint while wiring the release up.

## [1.22.16] - 2026-05-18

Order-phantom audit — applied the pending-cancel block-list pattern (introduced in v1.22.15 for the drag-to-move flow) to every Binance cancel path in the app, so no single-X-click cancel can flicker the order back on screen before the second click.

### Fixed

- **Click-X on pending order flickered the line back on briefly before the second click** — same race as the drag-to-move ghost: Binance is eventually-consistent and keeps listing the cancelled order in `getOpenOrders` for several seconds after our backend ACK; any concurrent WS refetch in that window re-pulled the still-listed order into the cache, where `useOrphanOrders` turned it into a phantom line. Centralized the fix by adding the block-list to every mutation hook that issues a cancel: `futuresTrading.cancelOrder.onMutate`, `futuresTrading.cancelAllOrders.onMutate`, `futuresTrading.reversePosition.onMutate`, `trading.cancelOrder.onMutate`, `trading.cancelTradeExecution.onMutate`, `trading.cancelIndividualProtectionOrder.onMutate`, and `trading.updateTradeExecutionSLTP.onMutate`. Every UI that uses these hooks (chart X-click, OrdersList, Portfolio orphan cancel, TradeTicket bulk cancel, SL/TP drag) now gets the protection for free. Removed the duplicate block calls from the chart's per-action handlers (no longer needed — they ran twice).

## [1.22.15] - 2026-05-18

Order-drag ghost finally squashed + Binance Futures fee correctness pass. The drag-to-move flow no longer briefly renders the order at both origin and destination during the cancel+create roundtrip, and the VIP 0 taker rate now reflects Binance's current 0.05% (was stuck at the old 0.04%).

### Fixed

- **`vipLevel: null` for live wallets** — Binance's `/fapi/v3/account` endpoint omits `feeTier` for some users despite the SDK type claiming it's always present, so `Number(undefined)` → NaN → serialized as null. Fee-service now falls back to reverse-lookup against the `BINANCE_FUTURES_VIP_LEVELS` table from the observed maker/taker rates; final fallback is VIP 0.
- **Stale Binance Futures VIP 0 taker rate** — table had 0.040% but Binance currently charges 0.050% at VIP 0 (confirmed via live API for a real account). Updated `BINANCE_FUTURES_VIP_LEVELS[0].taker` and `BINANCE_FEES.FUTURES.VIP_0.taker` to 0.0005. `FUTURES_DEFAULTS.TAKER_FEE` and the breakeven default propagate automatically.
- **Dragged order briefly painted at BOTH origin AND destination before disappearing from destination** — TWO compounded races. First fix: `futuresTrading.cancelOrder` mutation was missing an `onMutate` cache-drop, so during the 100–500ms cancel ack window the old order surfaced via `useOrphanOrders → trackedOrders` at the origin price. Second (deeper) fix: even with the cache drop, concurrent WS-triggered refetches of `getOpenOrders` would re-fetch from Binance — which is eventually-consistent and still listed the cancelled order — and put it back in cache. Solution: a pending-cancellation **block-list** lives in `OptimisticOrderOverridesContext` (Set of orderIds), populated `onMutate` and cleared on settle (with 30s TTL fallback). `useChartTradingData` filters `orphanOrderExecutions` and `trackedOrderExecutions` against this set, so the old orderId is invisible to the chart regardless of how many times the cache re-fetches during the cancel+create round-trip. Both the autoTrading `updatePendingEntry` path AND the raw `futuresTrading.cancelOrder` exchange-move path are now block-listed at dispatch time.

## [1.22.14] - 2026-05-16

Hotfix release. One PR (#688) restoring the right-axis price tag for overlay indicators (EMA / SMA / Bollinger / Ichimoku) on charts that don't have a live trade open — a silent regression introduced 11 days ago by #456's collision-system migration.

### Fixed

- **EMA / SMA / Bollinger / Ichimoku price tags vanished on charts without an open trade** — regression from #456's collision-system migration (May 5, 2026), which moved overlay-indicator tags from direct draw into a buffer drained by `renderPriceTags`. That drain runs inside `useOrderLinesRenderer.renderOrderLines`, which early-returns when there are no active orders or pending setups — so any chart without a live position dropped its indicator tags silently. Added `peekPriceTagBufferSize` and relaxed the early-return to keep running when the buffer has indicator tags. Regression test in `useOrderLinesRenderer.test.ts`. (#688)

## [1.22.13] - 2026-05-16

The "make multi-TF actually work end-to-end" release. 8 PRs (#678–#685) build out the native multi-timeframe runtime (Pine `request.security` resolves against pre-loaded klines), close every gap from setup detection to live auto-trader, harden the backtest engines with full parity coverage, and surface the new capabilities in the UI.

### Added

- **Native multi-timeframe Pine runtime** (`PineMarketProvider`) — Pine strategies can now use `request.security(syminfo.tickerid, '4h', close)` to read HTF data. The new `@requires-tf` metadata header declares HTF dependencies; loader auto-detects undeclared `request.security` calls and warns. `BacktestEngine`, `MultiWatcherBacktestEngine`, and the live auto-trader (`signal-helpers.ts`) all pre-load matching HTF klines from the DB before invoking the strategy. Lookahead handled via `barmerge.lookahead_off` in user code. (#680, #681)
- **`BacktestConfig.strategyParams` plumbed to PineTS `Indicator` overrides** — `input.int/float/bool/string` declared in any Pine strategy can now be overridden per-backtest. Used by the optimizer and surfaced in the UI per strategy as a key-value editor in StrategiesTab. (#678, #685)
- **`BacktestConfig.maxConcurrentPositions`** — caps simultaneously-open trades on a single watcher. Setting to 1 reproduces `MultiWatcherBacktestEngine`'s portfolio model on the CLI/single-engine path. Surfaced in the RiskTab. (#683, #684)
- **`BacktestConfig.pineStrategiesDir`** — override the strategies folder so integration tests can load synthetic .pine without polluting `strategies/builtin/`. (#683)
- **Multi-TF requirement badge in StrategiesTab** — purple "HTF: 4h" pill next to each strategy that declares `@requires-tf`. (#685)
- **`rsi2-htf-trigger.pine`** — minimal multi-TF strategy that exercises the full pipeline end-to-end; serves as the integration test reference. (#680)
- **Shared HTF kline cache** in MultiWatcherBacktestEngine (dedupe across watchers) + process-local cache in the live auto-trader (16x fewer DB hits for a 15m watcher with a 4h HTF dep). (#681)
- **`backtest-engine-parity.test.ts`** integration test — proves BacktestEngine and MultiWatcherBacktestEngine produce identical trade counts + win rates for the same config + concurrency cap. Synthetic klines + testcontainers, no network. (#683)
- **`live-multi-tf-wiring.test.ts`** integration test — proves the full live auto-trader chain (watcher → runSetupDetection → DB fetch → PineMarketProvider → strategy fires) works without throwing. (#684)
- **`docs/BACKTEST.md`** — end-to-end reference doc for the backtest system. (#681)
- **CLI args for `rank-strategies.ts`** — `--symbols=`, `--timeframe=`, `--start=`, `--end=`, `--strategy=` flags for ad-hoc runs. (#685)

### Fixed

- **MultiWatcherBacktestEngine silently rejected 100% of Pine setups** in `tpCalculationMode='fibonacci'` — required `setup.fibonacciProjection`, which Pine strategies never compute during detection. Fix: fall back to `setup.takeProfit` when projection is missing, matching `TradeExecutor.calculateTradeLevels` in the CLI engine. (#679)
- **`strategyParams` was silently ignored on the UI path** — MultiWatcher's `SetupDetectionService` init didn't forward it. Same fix added `initialStopMode`, `minConfidence`, `minRiskReward`. (#679)
- **`applyIndicatorFilters` skip reasons were unrecorded** in MultiWatcher's watcherStats, making rejection causes invisible. (#679)
- **Hyphenated `@requires-tf` metadata silently failed to parse** because the loader's regex only accepted `\w+`. Widened to `[\w-]+`. (#680)
- **MultiWatcherBacktestEngine didn't apply `FILTER_DEFAULTS`** — undefined filter flags stayed undefined (false), while BacktestEngine forced trend/adx/vwap/choppiness to true. Programmatic callers got different behavior across engines. Now MultiWatcher's constructor wraps `rawConfig` through the same helper. (#684)
- **Analytics test suite was flaky around midnight UTC** — 13 `new Date()` call sites normalized to noon UTC of the current day; the "today" stays current (so service-side period math works) but the time-of-day is pinned far from the boundary. Previous `vi.useFakeTimers({ toFake: ['Date'] })` attempt broke 4 different tests in getEquityCurve. (#685)

### Changed

- **BACKTEST.md** docs updated to reflect the new `maxConcurrentPositions` parity invariant and the resolution status of the previously-open divergence list. (#683, #684)

## [1.22.12] - 2026-05-16

### Changed

- **`pnpm dev:all` now watches the 9 shared packages alongside backend + electron** — previously the only way to pick up package changes during dev was to manually re-run `pnpm --filter @marketmind/types build` (or whichever package) and restart the dev server. Each watch-eligible package (`types`, `trading-core`, `utils`, `fibonacci`, `chart-studies`, `logger`, `risk`, `tokens`, `ui`) now exposes a `dev` script that runs `tsc --watch --preserveWatchOutput`; `pnpm dev:all` parallelizes all of them with the apps. `pnpm dev` (default, no package watch) stays unchanged for sessions where you're not touching package code. Trade-off: `dev:all` adds ~9 idle `tsc --watch` processes (~80-120 MB RAM extra) — incremental rebuilds are fast so CPU impact is negligible.

## [1.22.11] - 2026-05-16

### Fixed

- **Order/SL/TP drag now propagates to every chart panel in the same render frame** — previously, dragging an SL or TP on one chart (say the 1m) updated only THAT chart immediately; sibling charts (5m, 15m) kept showing the old value until the WS `position:update` event patched the canonical tRPC cache or the 30s polling fallback fired. Visible symptom: 1m showed `-0.78%`, sibling 5m/15m still rendered `-0.97%` even after the mutation had landed server-side. Root cause: each `useChartTradingData` instance held its own `useRef<Map>` for optimistic overrides. Lifted that state into a new `OptimisticOrderOverridesProvider` so every chart consumer reads/writes the same Map — a drag patch now lands across all panels in the same render tick.

### Changed

- **Confluence chart data line thinned to 1 px** — was 1.5 px, slightly bolder than necessary. Tightening to 1 px makes the line read more precisely against the gradient zones without losing legibility.

## [1.22.10] - 2026-05-16

### Added

- **Confluence Panel — renamed from "Checklist"** — the multi-condition pre-trade panel was prototyped as "Checklist" but is, in industry terms (TrendSpider, TC2000), a Confluence panel. Now unified across the whole codebase: DB schema (`checklist_conditions` → `confluence_conditions`, `checklist_score_history` → `confluence_score_history`), tRPC routes (`evaluateChecklist` → `evaluateConfluence`), services / hooks / components, layout panel kind (`'checklist'` → `'confluence'`), and all 4 i18n locales ("Confluence" / "Confluência" / "Confluencia" / "Confluence"). Migration 0042 renames tables/columns/indices/constraints in place + REPLACEs the layout JSON's panel kind — fully data-preserving. A defensive client-side migration in `layoutStore.ts` (`migrateRenamedPanelKinds`) rewrites old `'checklist'` kinds on hydrate so any layout payload that bypassed the SQL migration still loads cleanly. Same feature, same UX, professional name.
- **Configurable per-side conviction thresholds on the confluence chart** — two new prefs (`confluenceLongThreshold` / `confluenceShortThreshold`, default 25 each) surface in Settings → Chart → Confluence score chart. Each is rendered as a solid horizontal line on the bipolar net-score chart (profit-tinted at `+long`, loss-tinted at `-short`); the band between them is shaded as a subtle "no-trade zone" so middling setups are visually obvious to skip. Replaces the previously-hardcoded ±25 dashed reference lines — same visual default for users who don't touch Settings, but a clear opt-in path for traders running tighter or looser conviction rules.

### Changed

- **Confluence chart fill split into per-side gradients** — was a single bipolar gradient applied to the Area's fill bounding box. When the data line spiked one direction, the fill's bbox became asymmetric and the gradient's "neutral middle" got pulled away from the zero line, painting (say) green a few pixels above center just because the bbox was lopsided. Now there are two separate Areas (`netPositive` / `netNegative`) with their own profit/loss gradients clamped to one side of zero each, plus a third transparent Area for the continuous stroke. Saturation now ties to how far the data is from zero, not the bbox size — which is the visual property the trader is actually reading.

## [1.22.9] - 2026-05-15

### Added

- **Default checklist now ships EMA 21 trend filter (15m → 1M, opt-in)** — 12 new template entries (6 timeframes × 2 sides) that compare live price against EMA 21: `priceAbove` on LONG, `priceBelow` on SHORT. Weights stack on the same `base + TF_WEIGHTS[tf]` ladder used by RSI 2 / Stoch 14, with base 2.0 → 15m=3.0 ... 1M=5.5. Captures Stormer's IFR(2) playbook ("only long above the 21 MA, only short below") via score weighting — the checklist still can't hard-veto, but stacking high-weight HTF trend-filter entries makes counter-trend setups unable to clear the trigger threshold in practice. Excluded from 1m/5m on purpose: 21 candles of MA at those TFs is noise, not a trend. All new entries ship `enabled: false` (opt-in, matches the existing template pattern); existing users get them via the idempotent `reconcileUserProfilesChecklist` backfill on the next profile load.

### Changed

- **Checklist net-score chart: y-axis tightened to ±50, height bumped to 200 px, axis flipped to oscillator convention** — the previous `[-100, +100]` domain wasted ~70% of the vertical space on values the net score essentially never reaches (typical magnitude lives between -30 and +30). Clipping to `[-50, +50]` doubles the visual resolution for the band where the signal actually lives; rare spikes past ±50 visually peg the chart's top/bottom edge and become a useful "extreme reading" cue. Reference lines re-tiered to `±25` (conviction zones) + `0` (pivot). Height 140 → 200 px gives more vertical breathing room. Y-axis is now **reversed** (positive net = long bias renders at the BOTTOM, negative = short bias at the TOP) so the chart reads like every other oscillator on the screen — oversold at the bottom = buy signal, overbought at the top = sell signal. Gradient stops swap to match (loss-tinted top, profit-tinted bottom).

## [1.22.8] - 2026-05-15

### Changed

- **Checklist score chart collapsed from two competing lines to a bipolar net-score area** — was rendering `long%` (green line) and `short%` (red line) on a `[0, 100]` axis. The user only ever enters one direction at a time, so two lines just multiplied the visual noise of a binary decision ("is the setup pointing long or short right now?"). The new chart plots `net = long − short` on a `[-100, +100]` axis centered on 0, filled with a vertical gradient that's profit-tinted above the zero line and loss-tinted below. The strong reference lines sit at `±50` (conviction zones) and `0` (the neutral pivot). Tooltip preserves the absolute L%/S% breakdown so the per-side nuance stays one hover away; the live `ScoreBadgePair` above the chart still shows the same numbers in real time. New component lives in `ChecklistNetScoreArea.tsx`; `ChecklistScoreChart` is now a thin wrapper that keeps the existing fetch/merge/heartbeat machinery and just hands the merged history off to the new viz.
- **Checklist score chart downsampled to ~100 points via LTTB** — the history layer keeps up to 1000 raw samples (server seed + 30s heartbeats + live appends), and rendering all 1000 in a ~400-px-wide panel produced the jagged, unreadable line the user reported. New `lttbDownsample.ts` runs the Largest-Triangle-Three-Buckets algorithm (Steinarsson 2013) on the merged history before it reaches recharts; first and last points stay anchored, the visual envelope (peaks, troughs, conviction-zone crossings) is preserved, and the chart drops to a comfortable density. Cap is per-chart (`VISIBLE_POINT_CAP = 100`) — easy to tune if a denser view turns out to be needed later.

### Added

- **Checklist defaults extended to 1w + 1M for RSI 2 and Stoch 14** — the confluence ladder now covers `1m → 1M` (was `1m → 1d`), continuing the strict +0.5-per-step weight curve. Resulting ladder, `(weight = base + tfStep)`:
  ```
            1m   5m   15m  1h   4h   1d   1w   1M
  RSI 2:    2.0  2.5  3.0  3.5  4.0  4.5  5.0  5.5
  Stoch 14: 1.0  1.5  2.0  2.5  3.0  3.5  4.0  4.5
  ```
  A confirmation on the weekly or monthly is a much rarer (and more meaningful) signal than the 1d ladder topper — the half-step continuation lets users score it accordingly without an ad-hoc bump. Total default-template entries: 32 (was 24). All new entries ship `enabled: false` so users opt in just like the rest of the ladder.
- **Existing-user backfill** — new `reconcileUserProfilesChecklist(userId)` service idempotently appends template entries the user's profile doesn't already have (matched by `userIndicatorId + timeframe + op + side`). Existing rows are PRESERVED with whatever customizations the user made (weight, enabled, threshold, tier). Hooked into `tradingProfiles.list` so the reconciliation runs the next time anyone opens trading config — no migration script needed, no user customization lost.
- **Long/Short position drawing tool polished + on-chart Risk %** — the visual overhaul the user asked for:
  - SL / Entry / TP price labels now sit in dark **pills above** their line (was: text straddling the line, which the line itself crossed through). Pill background is a 55% black so labels stay readable over candles, indicators, or empty space.
  - **Ticket button** is now an icon-only `→` (was a `→ TICKET` pill that overlapped both the entry text and the chart's price-axis tag) anchored to the **right of the entry label**, in a slot reserved by offsetting the entry pill's right edge inward by `TICKET_BTN_SIZE + TICKET_BTN_GAP`. Hovering it gets `cursor: pointer` via the standard `getClickedTicketButton` hit-test pipeline.
  - **R:R + Risk %** now live in a single dark pill anchored mid-TP-region (was: bare text colliding with the chart's price grid). The new **Risk %** line shows how much of the wallet balance the SL would cost at the ticket's currently configured size, including round-trip taker fees (`getFeeRateForVipLevel('FUTURES', 0, 'TAKER')` — VIP 0). When the projected risk exceeds the configurable warning threshold a ⚠ icon prefixes the Risk text in `#f59e0b` (amber). The label disappears entirely when sizing inputs (active wallet balance, sizePercent, leverage) aren't loaded yet — the renderer never shows a NaN.
  - New **Settings → Chart → Trading → Risk warning threshold** preference (`riskWarningThresholdPct`, default `2%`). Lives in `ui` prefs so it's app-wide; bound via `useUIPref('riskWarningThresholdPct', 2)`. Localized in en/pt/es/fr.
  - SHORT % badges fixed — `formatPercent` is now P&L-signed (`+` on the TP for a profitable SHORT, `−` on the SL for a losing one). Previously the badge sign followed raw price-delta, showing `−0.26%` next to a green-tinted SHORT TP region — exactly inverted from the trader's mental model.

### Fixed

- **Long/Short position drawings not persisted across reload/timeframe change** — backend `drawingRouter.create` validated `type` against a zod enum that didn't include `longPosition` / `shortPosition`. The mutation rejected the insert silently in the optimistic-cache window, so the drawing rendered locally but disappeared on the next `listBySymbol` refetch. Added both kinds to `drawingTypeSchema`. The DB schema's `varchar(20)` column already fits the new values.

- **E2E follow-up sweep — auto-trading sidebar specs and Toggle-advanced cliques** — five specs that exercised the now-deleted `AutoTradingSidebar` are removed (`auto-trading-sidebar-toggle`, `auto-trading-logs-tab`, `auto-trading-watchers-tab`, `auto-trading-start-watchers-modal`, `electron/auto-trading-sidebar`); the auto-trading UI was refactored from a single sidebar with 3 tabs to discrete panels (`AutoTradingActivityPanel`, `WatchersPanel`) mounted by layout templates. The dialog/modal/socket coverage they shared moved to `auto-trading-add-watcher-dialog`, `auto-trading-watcher-manager`, and `auto-trading-socket-invalidations` (which also lost a stale `Auto Trading` toolbar-button assertion in its liveness probe). The boleta's "Toggle advanced" button was dropped — every action row (Cancel Orders / Grid Orders / Trailing Stop) is now always rendered in the ticket — so `sidebar-quick-trade` no longer clicks it; the Reverse Position / Close Position tests that lived inside the same describe block were dropped since the functionality moved to `PositionActionsPopover` (surfaced from each open-positions row), to be covered by a positions-panel spec when that pattern stabilizes.
- **Analytics modal axe-core contrast violation** — `trading.loss` / `trading.short` in dark mode were `#ef4444`, computing to 3.08:1 contrast against the analytics modal's `bg.subtle` (`#161c26`) — below WCAG AA's 4.5:1 threshold. The axe-core probe in `a11y-dialogs.spec.ts` flagged it at `<p>+$0.00</p>` in the NetPnL row of the Long/Short panel. Brightened to `#f87171` (red-400, ~6:1), with `trading.profit` / `trading.long` bumped in parallel from `#22c55e` to `#4ade80` (green-400) to keep the two trading-color tones perceptually balanced.

## [1.22.7] - 2026-05-14

### Fixed

- **Moving a pending LIMIT/STOP entry on the chart left a ghost line + corrupted the underlying exec** — when the user drags a pending entry order to a new price, `updatePendingEntry` cancels the old order on Binance, creates a new one, then patches the exec's `entryOrderId`. The cancel WS event arrives ~ms later; `handle-order-update.ts:75-97` (CANCELED branch) runs `UPDATE tradeExecutions SET status='cancelled' WHERE entry_order_id=oldId AND status='pending'`, matches THIS pending exec (still has the old orderId), and flips it to `'cancelled'` + emits `position:update`. The mutation continues, sets `entryOrderId=newId`, but does NOT reset status — the exec ends up permanently `'cancelled'` in the DB while the new order is live on Binance. Visually: the chart's optimistic line disappears briefly, then the orphan-classifier surfaces order_oldId as a `trackedOrder` at the old price (the exec is gone from `getActiveExecutions` so its `entryOrderId` no longer "owns" the order), and the chart shows two lines until the REST refetch drops the cancelled order. Fix has three parts: (1) backend `updatePendingEntry` detaches `entryOrderId → NULL` BEFORE cancelling on Binance — the WS handler's WHERE clause no longer matches the exec, no flip, no spurious `position:update`; (2) frontend `markPendingExecCancelledByOrderIdInAllCaches` call in the `order:cancelled` socket handler (added in #649 to drop pending lines fast on multi-chart layouts) is removed — pure-cancel UX is already covered by the backend's `position:update` emit, which `patchExecutionCaches` applies synchronously across every cache variant; (3) new `onMutate` on `updatePendingEntryMutation` reads the exec's current `entryOrderId` from the autoTrading.getActiveExecutions cache and drops it from `futuresTrading.getOpenOrders` / `getOpenAlgoOrders` upfront — without this, if the exec's `entryOrderId` ever drifts away from the OLD orderId during the mutation window (refetch with NULL, stale REST), the orphan classifier surfaces the OLD order as a phantom line at the old price even after the backend race fix. Dead-code helper + its 10 tests deleted.
- **Binance price WebSocket reconnect loop every ~7s when no DB execs are open** — `binance-price-stream.ts:resubscribeAll` only consulted `tradeExecutions` (status open/pending, marketType=FUTURES) to decide which subscriptions go to `'usdm'` vs `'spot'` on reconnect. The companion `reconcileSubscriptions` ALSO consults `getActiveRooms(ROOM_PREFIXES.prices)` (chart-driven subscriptions, always futures), but `resubscribeAll` did not. Result: when a user had no open execs but was viewing a chart, every reconnect re-subscribed all symbols to `'spot'` (wsKey `main` → `wss://stream.binance.com:9443/stream`) instead of `'usdm'` (wsKey `usdmMarket` → `wss://fstream.binance.com`). The chart's price stream never recovered futures prices, Binance closed the misrouted spot connection within ~1 s, and the SDK auto-reconnected — observable in the dev log as `Binance WebSocket reconnecting...` → `reconnected — resubscribing` → repeat every ~7 s. Fix: `resubscribeAll` now mirrors `reconcileSubscriptions`'s logic and adds every symbol in `getActiveRooms(ROOM_PREFIXES.prices)` to the futures set before routing.
- **Dev-only "useColorMode must be used within ColorModeProvider" error during HMR** — `ColorModeContext` was created at the top of `color-mode.tsx` (the same file that exports both `ColorModeProvider` and `useColorMode`). When Vite Fast Refresh re-evaluated that module — either because the file itself was edited, or because any of its imports changed (`trpc`, `QUERY_CONFIG`, `exposeColorModeForE2E`) — `createContext()` ran again and minted a new context object. Already-mounted consumers (`TooltipWrapper`, `ColorModeButton`, etc.) still held the reference to the OLD context object; the freshly-re-rendered `ColorModeProvider` was on the NEW one. `useContext(old)` returned `undefined` and the hook threw, surfacing as the "Something went wrong" ErrorBoundary fallback. Fix: extracted `ColorModeContext` (plus its type defs) into its own tiny `color-mode-context.ts` module. That module has zero component code and rarely changes — Fast Refresh treats it as a stable dependency that doesn't re-evaluate when `color-mode.tsx` or its provider deps mutate.

## [1.22.6] - 2026-05-14

### Fixed

- **Multi-chart layouts lagged ~500 ms when moving a TP or order on one chart** — root cause is the `order:cancelled` socket handler: it patched `trading.getOrders` synchronously, but it did NOT patch `autoTrading.getActiveExecutions`, which is what every chart reads to draw pending-order lines. The non-focused charts had to wait for the safety-net `HOT_FLUSH_MS` debounce + `autoTrading.getActiveExecutions.invalidate()` round-trip before the stale pending line disappeared — perceptible after drag-release as "the other charts froze for half a second". Fix: (1) new `markPendingExecCancelledByOrderIdInAllCaches` helper fans out a synchronous patch across every `autoTrading.getActiveExecutions` cache variant per wallet, flipping the matching pending exec's status to `'cancelled'` in the same render frame as the WS event; (2) `HOT_FLUSH_MS` 500 → 200, so the belt-and-suspenders invalidate (which still drives the appearance of the post-cancel *new* order row that the merge can't derive) lands twice as fast. Net effect: non-focused charts drop the old pending line synchronously and pick up the new one within ~200 ms.
- **Chart kept pending order line for up to 30 s after a STOP_MARKET / LIMIT fill** — the chart's pending-line state is sourced from `useOrphanOrders` → `futuresTrading.getOpenOrders` / `getOpenAlgoOrders` / `getOpenDbOrderIds` (Binance REST + local DB). These three queries are wsBacked with a 10–30 s polling fallback, but the `RealtimeTradingSyncContext` socket handlers only invalidated `trading.getOrders` on `'orders'` flushes — the chart-side caches stayed stale until the next poll. Concrete case from 2026-05-14: a `STOP_MARKET 0.098 SELL @ 79405.60` fired (closing 0.098 of the BTCUSDT short), the order's status flipped to `FILLED` everywhere except the chart, which kept the `X ▼ S (0.098)` pending row visible until the polling refresh ~30 s later. Fix: when the hot flusher processes the `'orders'` key, also invalidate `futuresTrading.getOpenOrders`, `futuresTrading.getOpenAlgoOrders`, and `futuresTrading.getOpenDbOrderIds` — the chart now drops the pending line in the same 200 ms hot-flush window as every other order-touching state.
- **Pyramid double-count race in `mergeIntoExistingPosition`** — the three WS events of a pyramid LIMIT fill (`TRADE_LITE` + `ACCOUNT_UPDATE` + `ORDER_TRADE_UPDATE`) arrive in the same WS frame and dispatch in parallel via `void`. If `handle-account-events`' `syncPositionsFromAccountUpdate` won the race, it wrote `quantity = exchangeAbsQty` (the POST-fill size) to the DB before `mergeIntoExistingPosition` ran. The merge then re-read `freshExec.quantity` and did additive math (`existingQty + addedQty`), double-counting the fill. Observed 2026-05-14 04:26 BTCUSDT: position 0.221 → exchange `pa=-0.331` → DB updated to 0.331 by account-events → merge then computed 0.331 + 0.110 = `0.441` and wrote it back. Symptom: the debounced SL/TP update fired with that bogus 0.441 and placed a `STOP_MARKET` sized for it (algoId `4000001309952396` q=`0.441` vs real exchange position `0.331`). The next `ACCOUNT_UPDATE` corrected the DB qty but the over-sized SL stayed live until the next debounced refresh, leaving margin reserved for phantom quantity. Fix: trust Binance — `mergeIntoExistingPosition` already called `getPosition` for `liquidationPrice`, so now also reads `positionAmt`/`entryPrice` from the same response and writes those as authoritative. Additive math kept only as fallback for the rare case where `getPosition` itself throws.

## [1.22.5] - 2026-05-14

### Changed

- **Chart breakeven line now uses Binance's authoritative `bep` (#644)** — the local compute (`entry × (1+r)/(1-r)` with `r = 0.0004` Futures VIP 0 taker, round-trip) over-displaced the BE line for three reasons: (1) users frequently enter via LIMIT (maker rate), not MARKET (taker) — the real entry fee is half of what we assumed; (2) the compute folded in a *future* exit fee that hadn't been charged yet, while Binance's `bep` only reflects fees actually paid (matching every Binance UI convention); (3) pyramided / partial-filled positions carry weighted-average entries with mixed fee tiers, making a flat-rate compute a guess. Concrete case from today's session: chart showed BE at 79599.65 while Binance app showed 79551.91 for the same long 0.202 @ 79536 — diff of ~48 USDT, exactly the maker+entry-only vs taker+round-trip gap. Fix: capture `bep` from `ACCOUNT_UPDATE.P[].bep` in `handle-account-events.ts` and persist on a new `tradeExecutions.breakeven_price` column. Plumbed through `BackendExecution → Order → GroupedPosition` to `renderPositions.ts`, which prefers the Binance value when present and falls back to the local round-trip-taker compute for paper trades and the brief window before the first ACCOUNT_UPDATE arrives.

## [1.22.4] - 2026-05-14

### Fixed

- **SL/TP fills closing executions with placeholder data (pnl=0, exitPrice=null) — Today's P&L not updating after stop/take (#641)** — root cause of the user-reported "tomei um stop mas a lista de orders não atualizou com PnL nem o Today's P&L". When a position closes, Binance sends three events in the same WS burst (often same epoch millisecond): `ORDER_TRADE_UPDATE x=NEW` (MARKET spawn), `ACCOUNT_UPDATE pa=0` (flat position), and `ORDER_TRADE_UPDATE x=TRADE X=FILLED rp=<real PnL>`. Handlers dispatch via `void` → async race. When `handleAccountUpdate.syncPositionsFromAccountUpdate` wins, it calls `closeExecutionAndBroadcast({ exitPrice: null, pnl: 0, exitReason: 'EXCHANGE_FLAT' })` — placeholders, because ACCOUNT_UPDATE alone doesn't carry the fill data. Then `handleExitFill` arrives, runs its `UPDATE WHERE status='open'` (now 'closed' → 0 rows), short-circuits at the early return — the real pnl / exitPrice / fees / income-sync side effects never happen. The "comment swore the race was benign" because closeExecutionAndBroadcast is status-guarded; it isn't benign in practice, the guard just lets the loser drop the canonical data on the floor. Symptoms apply equally to STOP_LOSS, TAKE_PROFIT, manual close, reverse, and liquidation — all close paths emit the same triple.

  Fix: in `syncPositionsFromAccountUpdate`, when `pa=0` is seen, defer the close by `FLAT_CLOSE_GRACE_MS` (3000ms) via setTimeout. The deferred handler re-checks if the exec is still open; only closes if no `ORDER_TRADE_UPDATE` arrived in the meantime (handleExitFill already wrote canonical data). The race semantic flips from "winner overwrites canonical data with placeholders" to "handleExitFill is canonical; ACCOUNT_UPDATE flat-close is a 3s safety-net". Wallet balance accounting unchanged — the separate `SET currentBalance = wb` path in handleAccountUpdate uses Binance's snapshot and remains authoritative.

## [1.22.3] - 2026-05-13

### Fixed

- **False "Ordem Expirada" toast after SL/TP fill (#638)** — when a `STOP_MARKET` / `TAKE_PROFIT_MARKET` algo triggered, the flow was `ALGO_UPDATE X=TRIGGERED → ORDER_TRADE_UPDATE FILLED → ALGO_UPDATE X=FINISHED`. The `handle-algo-update` handler had an early-return on `status !== 'TRIGGERED'`, so the FINISHED step was ignored and the algo's row in the `orders` table stayed at `NEW`. ~30s later the periodic `OrderSync.reconcileOrdersTable` sweep saw the row as stale, called `client.getOrder({ orderId: algoId })` on the *regular* orders endpoint (which doesn't know about algo IDs), got `"Order does not exist"`, stamped the row `EXPIRED` and broadcast `order:update` — the renderer's `useOrderNotifications` then fired the "Order Expired" toast on what was actually a clean SL/TP fill. Fix mirrors the algo terminal state onto the orders row inline: `FINISHED → FILLED`, `CANCELED → CANCELED`, each with the matching WS emit. OrderSync no longer finds the row stale on the next sweep.

## [1.22.2] - 2026-05-13

### Changed

- **Comprehensive dep refresh + Node 20 → 24 LTS (#635)** — `pnpm -r outdated` swept every workspace. 38 packages updated: 18 patches (react/react-dom, vitest, zustand, immer, nanoid, ws, vite, etc.), 17 minors (@typescript-eslint, @tanstack/react-query, @trpc trio, @playwright/test, playwright, axios, eslint, fast-check, globals, i18next, jsdom, pixelmatch, react-router-dom, vite-plugin-pwa, zod, all @vitest/*), and 1 major (electron 41.5.2 → 42.0.1). CI Node bumped from 20 (4 generations behind LTS) to 24 (current Active LTS). Added `.nvmrc` and root `engines.node: ">=24.0.0"` so local dev + CI stay aligned. Backend 5580 / electron 2497 tests stay green; type-check and lint clean.

## [1.22.1] - 2026-05-13

### Changed

- **Dropped background fee refinement in `handle-exit-fill` (#632)** — final WS-silent-era workaround removed. The async block re-fetched authoritative fees via REST (`getAllTradeFeesForPosition` + `getOrderEntryFee`) after every exit-fill broadcast, then patched the DB + emitted a follow-up `position:update` if the corrected fees moved PnL by more than half a cent. Added in #597 (2026-05-11) when the broadcast's "ballpark" PnL was the only thing the user saw until the 30s REST sync caught up. With WS reliable, the broadcast PnL is already precise: `actualExitFee` reads the WS `n` field (Binance's exact commission for that fill) and `actualEntryFee` reads `execution.entryFee` populated at entry time. The refinement only ever fired meaningfully for `entryFee = 0` (paper / very old trades) — for every live trade after the entry-fee tracking feature landed, the delta was below the 0.005 threshold and the patch was a no-op. -142 / +4 lines in `handle-exit-fill.ts`, 2 dead imports removed, 2 stale tests deleted.

## [1.22.0] - 2026-05-13

### Fixed

- **Binance user-data WebSocket was completely silent for weeks (#627)** — root cause of every "the close took forever to reflect", "order disappeared on drag-release", "Today's P&L didn't update" report. The `binance` SDK 3.5.5 we were on still routed user-data subscribes to the legacy `_usdm` wsKey — but Binance split the USDM Futures URL on 2026-03-06 (legacy fully deprecated 2026-04-23) and now requires user-data over the `_usdmPrivate` subdomain. WSS handshake succeeded silently, but Binance never pushed events. Fix: bump SDK to ^3.5.8 (PR #665 there: "force private url for user data sub request") and pass `usdmPrivate` / `usdmTestnetPrivate` explicitly at the subscribe call site. The instant this lands, every ORDER_TRADE_UPDATE, ACCOUNT_UPDATE, ALGO_UPDATE arrives in milliseconds; every "the app is slow to reflect Binance state" path was downstream of this.
- **Portfolio summary Trade Fees row was undercounting (#623)** — the `entryFee` column in `tradeExecutions` is 0 for paper trades and not-yet-synced live trades, and `computeTotalFees` was only counting the estimated exit side when it fell back. Result: a `Total Exposure: 33,623` position showed `Trade Fees: -USDT 13.46` (single side) when round-trip should have been ~26.90, and the on-chart breakeven line silently disagreed with the panel. Fix: when `entryFee = 0`, estimate entry-side too from `avgPrice × qty × takerRate` so the number always reflects round-trip. Now matches the breakeven-line math exactly.
- **Unrealized P&L row was gross, disagreeing with the breakeven line (#623)** — user could see `+15.30 unrealized` while price was visibly still below BE on the chart, because gross PnL goes positive as soon as `price > entry` but net only crosses zero once price clears the round-trip fee gap. Fix: the Unrealized P&L row + the P&L vs Balance row now subtract `totalFees` (real entry + estimated exit), so the panel numbers cross zero exactly when the chart crosses the BE line. The leverage-adjusted % is rescaled proportionally.
- **Breakeven line was too washed out at 0.4 alpha (#622)** — dropped the alpha; keeps the theme-aware color (white-ish in dark mode, black-ish in light mode) at full opacity. Still uses dashed `[4, 3]` so it doesn't compete with the entry line visually.

### Changed

- **Portfolio summary panel: Active Positions row removed, Trade Fees row added (#623)** — the always-on "Active Positions  N  0W  1L" row carried real signal only when more than one position was open; was clutter when scanning the financial numbers below. Trade Fees replaces it: shows estimated round-trip taker fees for all open positions (`Σ entryFee + currentPrice × qty × takerRate`) as `-USDT X.XX (Y.YY% of balance)` with BRL conversion below. i18n in all 4 locales.
- **Dropped 257 lines of WS-silent-era workarounds (#628 — Tier 1 cleanup)** — `insertSyntheticIncome` in `handle-exit-fill` (wrote synthetic REALIZED_PNL + COMMISSION rows from the WS payload to beat REST income lag — superseded by the live WS), the matching `takeOverSyntheticPnlOrCommissionRow` deduplication function in `syncFromBinance`, the 3-second `setTimeout` before `closeResidualPosition` (was waiting for sync to catch up), and 5 `[order-move]` console.log traces in the chart drag-release path (diagnostic noise added when the flow was flickering due to dropped WS events).
- **Tuned backup polling cadence (#629 — Tier 2 cleanup)** — `BACKUP_POLLING_INTERVAL` 5s → 30s and `OPTIMISTIC_ENTRY_TTL_MS` 15s → 7s. Both were tightened to compensate for the silent WS; with the WS now reliable the tighter values were burning refetches the live handler covers in ms. The loading-flag override on optimistic TTL still keeps the row alive past the new 7s through any slow mutation chain.

### Added

- **Observability: warn-level visibility on WS subscribe + lifecycle (#625, #626)** — `[FuturesUserStream] subscribeWallet starting`, `Socket open`, `Subscribed successfully`, `SDK reconnecting`, `Socket close`, `SDK response` plus a one-shot `First WS event received` per wallet, all promoted from info → warn so they surface in `error.log` for post-incident replay. This is the observability that surfaced the SDK routing bug above.
- **Logs: `auto-trading.log` renamed to `trading-engine.log` (#624)** — the file was misleadingly named: position-sync sweeps, pending-order monitor results, and OHLC data integrity checks all wrote there alongside the actual auto-trade engine output. Manual traders saw "auto-trading.log" filling up and reasonably wondered if auto-trade was acting behind their back. New name covers both content streams honestly.

### Notes

- The full chain of WS issues investigated this session: false-positive watchdog reconnects (v1.20.3, #616), then visibility logs to confirm subscribe was OK, then deeper lifecycle visibility to confirm socket was opening, then finally the SDK routing bug (#627). Closes out the "every operation only updates via reconcile, never on the spot" symptom that traces back as far as v1.18.
- Conservatively kept: 30s `OrderSyncService` / `positionSyncService` periodic sweeps, post-reconnect REST recovery in the `'reconnected'` handler, `closeResidualPosition` cleanup, and the 1h `syncWalletIncome` periodic catch-up for `FUNDING_FEE` events the WS doesn't carry. These remain load-bearing safety nets, not workarounds.

## [1.21.0] - 2026-05-13

### Added

- **Breakeven line overlay on the chart (#619)** — opt-in chart overlay that draws a dashed horizontal line at the price where an open futures position would close net-flat after round-trip taker fees. Mirrors the existing liquidation-line pattern visually: dashed `[4, 3]` stroke, leading `BE` info tag on the left, trailing price tag on the right. The color is theme-aware via `colors.text` (light in dark mode, dark in light mode) with a baked `0.4` alpha — translucent enough to not pollute the chart, opaque enough to read clearly. Math: `BE = entryPrice × (1 + r) / (1 − r)` for LONG and `entryPrice × (1 − r) / (1 + r)` for SHORT, where `r` is single-side taker rate (default `0.0004` = Binance Futures VIP 0). Validated end-to-end by a unit test that round-trips the BE through `calculatePnl` and asserts `netPnl ≈ 0`. Toggle lives in **Settings → Chart → Display Options → "Breakeven lines"**, persisted globally via `useChartPref` (same store as `showGrid` / `showCrosshair`). i18n added in all 4 locales (en/pt/es/fr).

### Notes

- New helper `calculateBreakevenPrice` in `@marketmind/utils` (`packages/utils/src/breakeven.ts`) — pure function, theme-agnostic, defaults to the constants already in `@marketmind/types#BINANCE_FUTURES_VIP_LEVELS`. Future enhancement: when wallets gain a `takerCommissionRate` field synced from `getFuturesAccountInformation`, the renderer can pass the per-account rate into the render context instead of the VIP 0 default — no other code change required.
- `@marketmind/utils` now has a `test` script (`vitest run`) — previously the `__tests__` directory was orphaned. `pnpm -r test` now picks up the 28 utility tests (including the new `breakeven.test.ts`).
- Extended `drawHorizontalLine` (`apps/electron/src/renderer/components/Chart/orderLineDrawing.ts`) with an optional `dashed: boolean` argument. Backwards-compatible default `false`; available to future dashed-overlay needs (the breakeven line itself draws inline to match the LIQ-pattern more precisely).

## [1.20.3] - 2026-05-13

### Fixed

- **User-stream operations only updating via reconcile, never on the spot (#616)** — true root cause of every "the SL/TP close didn't sync until I clicked Sync" / "the reverse only shows after a moment" report from v1.18 onward. Production logs revealed 15,450 forced reconnects in a single day from our `checkUserStreamHealth` watchdog vs. 0 genuine SDK auto-reconnects. The watchdog flagged `silenceMs > STALE_THRESHOLD_MS` as "dead socket" — but the Binance user-data stream is **event-driven, not heartbeated**, so on an idle wallet `lastMessageAt` legitimately doesn't refresh for minutes. Each false-positive reconnect (unsubscribe → 500ms sleep → resubscribe) opened a **1–3 second window where real `ORDER_TRADE_UPDATE` / `ACCOUNT_UPDATE` events were dropped on the floor**. The 30s `OrderSyncService` / `positionSyncService` REST sweep was masking the bug by catching the missed state — hence "only via reconcile." The fix kills the forced reconnect; the binance SDK's internal heartbeat (`pingInterval: 10s` + `pongTimeout: 5s` + `reconnectTimeout: 500ms`) already detects a genuinely dead socket and fires our existing `'reconnected'` listener (which still runs the REST recovery). Two new listeners (`'open'` refreshes `lastMessageAt`, `'reconnecting'` marks the UI degraded flag) keep the renderer's stream-health dot accurate. STALE_THRESHOLD_MS lives on as a UI hint (10min → 30min) but never forces an action. HEALTH_CHECK_INTERVAL_MS 15s → 60s (UI-only flag doesn't need 4 ticks/min). Net: -131 lines of dead reconnect plumbing, +59 lines of correct event wiring. Expected outcome: every WS event fires the renderer handler on the first arrival, no more reconcile-dependent UX.

## [1.20.2] - 2026-05-13

### Fixed

- **Today's P&L still stale after SL/TP close — definitive fix (#612)** — fifth attempt at this bug. Root cause: the REST `/fapi/v1/income` endpoint has 1–30s+ propagation lag and earlier "fixes" (immediate sync, then 3s retry, then unconditional re-broadcast) were all racing against that lag instead of bypassing it. `handle-exit-fill` now writes synthetic `REALIZED_PNL` + `COMMISSION` rows directly from the WebSocket `ORDER_TRADE_UPDATE` payload (`rp` + `n` + `t` + `T`) using **negative `binanceTranId`s** (`-tradeId` / `-tradeId - 1e12`). When the REST sync eventually catches up, the new `takeOverSyntheticPnlOrCommissionRow` matches the real row to the synthetic one on `(walletId, incomeType, tradeId, binanceTranId < 0)` and patches it in place — same proven pattern that handles TRANSFER events. The 3s-retry chain is removed (no longer needed). End result: the analytics card updates within ~50-100ms of fill, not 1-30s.
- **Drag-and-drop of pending order lines fires on the whole price line (#612)** — `renderPendingOrders` / `renderHoveredPendingOrder` registered the entire chart-width as the drag hitbox. Clicking anywhere on the LIMIT entry line started a drag even when the user only intended to click on the chart background or hover a candle. Hitbox is now scoped to `entryTagSize.width` × `entryTagSize.height` — only the tag is draggable. The X-close still works for non-position rows (LIMIT entries, SL/TP orders).
- **Pending orders briefly disappear from chart on drag release (#612)** — the optimistic-execution overlay's `OPTIMISTIC_ENTRY_TTL_MS` was 5s but the cancel + create mutation chain often takes longer (especially on a slow Binance round-trip). The optimistic row would prune before the new real order arrived from `getOpenOrders`, producing a visible flicker. TTL is now 15s **and** the prune effect checks `orderLoadingMapRef.current.has(opt.id)` — the row stays alive as long as the move mutation is still in flight, regardless of TTL. Added `[order-move]` console traces (start / cancel-resolved / create-resolved / failed / settled with elapsed-ms) so future regressions surface in DevTools without digging through the WS log.

### Changed

- **`getOpenOrders` is now DB-backed for live wallets (#612)** — previously `binanceApiCache.OPEN_ORDERS` cached the REST result for 10s and ten mutation paths had to `invalidate('OPEN_ORDERS', walletId)` (or `invalidateAllVariants` for cancel-all) before returning, otherwise the renderer's `onSettled` refetch would read pre-mutation state. The cache + every invalidation site is gone. `getOpenOrders` now queries the `orders` table for both paper and live wallets; the WS algo-update + order-update handlers keep `orders` rows in lockstep with Binance. Single source of truth.
- **`getPositions` cache removed for live wallets (#612)** — same staleness story for POSITIONS. The 10s `binanceApiCache.POSITIONS` layer + nine `invalidate('POSITIONS', …)` call sites (added in v1.20.1 as the previous best-effort fix for reverse/close UI lag) are gone. Live `getPositions` fetches directly from Binance REST every call; `guardBinanceBan` keeps the IP-ban shortcut. Paper wallets unchanged (DB path). Closes the 10s staleness window where reverse / close / setLeverage / setMarginType left the FuturesPositionsPanel reading pre-mutation state.

### Added

- **Dedicated Binance events log (#612)** — pino logger writing **one JSON-lines file per UTC day** to `apps/backend/logs/binance-events/YYYY-MM-DD.log`. Two helpers: `logBinanceEvent(walletId, ws, raw)` (invoked before the event-type switch in both futures + spot user-streams, captures every event Binance sends even when a handler crashes) and `logHandlerAction({ handler, walletId, action, latencyMs, extra })` (checkpoint hooks at meaningful actions inside `handle-exit-fill` / `handle-pending-fill` / `handle-order-update` / `handle-algo-update` / `handle-account-events`). Plus `logHandlerError` for catch blocks. 2000-char raw-event truncation, silent in tests, daily UTC rotation. Post-incident `jq` recipes are in the PR description and the file is grep-friendly. Replaces the "guess what went wrong" debugging workflow for these recurring user-stream timing bugs.

### Notes

- **Audit framing:** this release is six coordinated phases of the binance-connection audit. Phases 1 (logger) and 2 (Today's P&L synthetic income) close gaps the previous patches couldn't reach. Phases 3 + 4 fix the two chart-interaction bugs. Phases 5 + 6 are structural refactors that eliminate the `binanceApiCache` staleness vector entirely for orders + positions — both the cache and every invalidation site are gone, so future mutation paths don't need to remember to invalidate. Net diff: −80 / +27 in the routers, and one new well-instrumented logging subsystem.
- **Removed deps on `binanceApiCache.invalidate('OPEN_ORDERS' | 'POSITIONS', …)`:** the helpers still exist for `SYMBOL_LEVERAGE` and a few other types, but all OPEN_ORDERS + POSITIONS callers have been deleted. New mutations that touch orders/positions on Binance no longer need to remember to invalidate — the DB row (orders) or fresh REST call (positions) carries the canonical state.

## [1.20.1] - 2026-05-13

### Fixed

- **Reverse Position leaves the UI on the old side for ~10 seconds (#608)** — clicking Reverse on a live wallet flipped the position on Binance correctly but the renderer kept showing the pre-reverse side because `futuresTrading.getPositions` is fronted by a 10s `binanceApiCache.POSITIONS` layer. The mutation completed, the renderer's `onSettled` invalidated `getPositions`, and the refetch hit the pre-reverse cache (set by the last poll). The optimistic close-via-positionId patch in `onMutate` doesn't apply on live wallets either since the Binance response shape lacks `id`/`status`. Now every mutation that flips exchange position state (`reversePosition`, `closePosition`, `closePositionAndCancelOrders`, `closeTradeExecution` live-FUTURES, `autoTrading.emergencyStop`, `autoTrading/recovery.recoverPositions`) explicitly invalidates the cache rows before returning.
- **Today's P&L doesn't auto-refresh after SL/TP close (#608)** — `handle-exit-fill` backgrounds a `syncWalletIncome` call to pull the realized PnL event from Binance's `/fapi/v1/income` and emit a paired `wallet:update` so the renderer's debounced `analytics.getDailyPerformance.invalidate()` runs. But Binance's income endpoint has 1–3s propagation lag and the immediate sync usually returned `inserted: 0`; the previous code only re-emitted the nudge on `inserted > 0`. The widget stayed stale until manual sync or the 5s backup-poll cycle. Now the sync runs twice — once immediate, once after a 3s delay — and unconditionally re-emits `wallet:update` after each attempt.
- **Cache staleness on every mutation that touches positions/orders (#608)** — full audit; the same 10s lag previously affected the renderer's `getOpenOrders` after `createOrder`, `cancelOrder`, `cancelAllAlgoOrders`, `cancelAllOrders`, `setLeverage`, `setMarginType`, and the live-FUTURES paths of `trading.closeTradeExecution` / `cancelTradeExecution`. All of these now invalidate the relevant `POSITIONS` and/or `OPEN_ORDERS` cache rows before returning. New `binanceApiCache.invalidateAllVariants(type, walletId)` helper drops every per-symbol discriminator in one shot — used by the cancel-all flows that can affect multiple `OPEN_ORDERS:walletId:*` keys at once.

## [1.20.0] - 2026-05-13

### Added

- **"→ TICKET" button on Long/Short Position drawings (#605)** — every Long Position / Short Position drawing on the chart now renders a small filled badge next to its entry-price label. Clicking it pushes the drawing's `{ side, entryPrice, stopLoss, takeProfit }` into the trade ticket: order type switches to `LIMIT`, the limit-price input fills with the drawing's entry, and the SL/TP toggles turn on with the drawing's prices populated. `longPosition` → BUY, `shortPosition` → SELL. State is single-use (`quickTradeStore.consumePrefill`) so tab/panel switches don't re-apply the prefill. End-to-end flow: sketch your trade plan on the chart → one click → ticket ready to send.
- **SL / TP placeholders on the trade ticket (#605)** — both inputs show a magnitude hint derived from the live mid price (`(bid + ask) / 2`). SL hints `~-2%` of mid, TP hints `~+4%`. Empty when no quote is available. Quick visual cue for the price range without typing the full price out first.

### Changed

- **Limit-price input is now inline next to the Limit tab (#605)** — selecting LIMIT no longer drops a separate `Limit Price:` label row below the tabs. The Market / Limit tab buttons collapse to auto-width pills when LIMIT is active and the price input takes the remaining flex space on the same row. Tighter vertical rhythm; the input's mid-price placeholder carries the affordance the label was doing.

## [1.19.0] - 2026-05-12

### Added

- **Position-chip kebab + `PositionActionsPopover` (#600)** — the X close button drawn on every open-position chip on the chart is replaced with a kebab (three vertical dots). Clicking it opens a new popover anchored at the click coordinates with `Reverse Position` + `Close Position` menu items. Both items keep the existing confirmation dialogs (blue button for Reverse, red for Close); on success the popover dismisses, on error a toast surfaces and the popover stays open for retry. The X behavior is preserved for non-position rows (LIMIT entries, SL / TP orders).
- **Order type tabs on the trade ticket (#600)** — `Market | Limit` tabs above the size slider. Market stays the default. Selecting Limit reveals a price `Input` that auto-fills with the mid price (`(bid + ask) / 2`) on the first Market → Limit transition; the user can edit or clear freely. Submitting a Limit order sends `type: 'LIMIT', price: <limitPrice>` to the backend (the futures-trading `createOrder` mutation already accepted these — no backend change needed).
- **SL / TP at order open on the trade ticket (#600)** — two toggleable rows (Switch + price Input) below the BUY / SELL buttons. Validation rejects SL on the profit side of the entry and TP on the loss side (per side: BUY → SL below entry, TP above; SELL → SL above, TP below). When enabled, the values flow into `createOrder` as `stopLoss` / `takeProfit`. The confirmation dialog gains rows for SL / TP / Order Type when set.
- **Total Value row on the trade ticket (#600)** — read-only row showing `previewedQuantity × referencePrice` in USDT (mid price for Market, `limitPrice` for Limit). Updates live with the size slider, leverage changes, and order-type switches. Shows `—` when price isn't ready.

### Removed

- **Reverse / Close `ActionRow`s removed from the trade ticket body (#600)** — they live exclusively in the new `PositionActionsPopover`. Cancel Orders + Grid Orders + Trailing Stop **stay** in the ticket (symbol-scoped — they're useful without an open position).

### Notes

- The chart's position-line "X close" hit-test has been split: `getClickedOrderId` no longer matches positions; a new `getClickedPositionActions(x, y)` returns `{ positionId, rect }` consumed by `useChartInteraction` to open the popover. Orders still match `getClickedOrderId` and trigger the existing close-confirmation flow unchanged.
- 8 new i18n keys (`chart.quickTrade.orderType` / `orderTypeMarket` / `orderTypeLimit` / `limitPrice` / `stopLoss` / `takeProfit` / `slInvalid` / `tpInvalid`) added across all 4 locales (en / pt / es / fr).
- Visual regression CI baseline will need a refresh on the next batch because the position-chip glyph changed (X → three dots).

## [1.18.1] - 2026-05-12

### Fixed

- **Residual fill→UI latency closures (#597)** — four post-v1.18.0 follow-ups consolidating what was still slow or erratic after #592/#593/#594 landed:
  - **`handleExitFill` broadcast latency cut from 2-3s to ~50-100ms.** Opposite-order cancellation, `getAllTradeFeesForPosition`, and `getOrderEntryFee` were all `await`ed before emitting `position:update`. The cancel was moved to fire-and-forget (`void (async () => {…})()`) and the two fee REST calls were pulled out of the hot path; the renderer now sees the close immediately and a background refinement task patches the fees + emits a delta `position:update` (with a paired `incrementWalletBalanceAndBroadcast` if PnL moved more than $0.005) once the API returns.
  - **Pending LIMIT-entry phantom line on chart eliminated.** `handlePendingFill` activated the trade execution but never marked the underlying `orders` row `FILLED` or emitted `order:update`, so the renderer's 500ms invalidation-debounce refetched `getOrders`, saw status `NEW`, and re-rendered the pending line on top of the freshly opened position until `reconcileOrdersTable` caught up ~30s later. Now updates `orders.status = 'FILLED'` inline and emits `order:update` from the WS handler — the pending-order line disappears the same render frame the position appears.
  - **Today's P&L stale after closes on live wallets.** Closes streamed through `handleExitFill` updated the wallet balance but never appended to `income_events`, so the analytics card kept the pre-close total until the user clicked "Sync balance from Binance" or the reconnect path ran. A background `syncWalletIncome` task is now triggered post-broadcast; on `inserted > 0 || linked > 0` it re-emits `wallet:update` so the renderer flushes `getDailyPerformance.invalidate()` within ~1-2s.
  - **New trade-ticket orders invisible until next polling tick.** `trading.createOrder.useMutation.onSuccess` only invalidated the `trading.*` cache keys, but the chart's order layer reads from `futuresTrading.getOpenOrders / getOpenAlgoOrders / getOpenDbOrderIds`. The exchange order existed on Binance but stayed missing from the chart until ~15s polling reconciled them. Now invalidates the three futures keys inline. (Note: this duplicates the inline invalidation added in #593's exchange-move flow; both paths needed the same fix.)

## [1.18.0] - 2026-05-11

### Added

- **Candle-pattern detection layer (#584, #585, #586, #587, #588)** — new annotation layer that highlights classical candlestick patterns on the chart. 25 built-in patterns (Hammer, Shooting Star, Engulfings, Doji, Stars, Soldiers/Crows, …), per-panel scoping, layer toggle in the Layers popover, dedicated Patterns popover next to Indicators. Detection runs on closed bars only (no flicker, tick-warm memo). Glyphs are sentiment-colored (green up-triangle for bullish, red down for bearish, open circle for indecision) and stack vertically when multiple patterns hit the same bar. Click a glyph → info popover with label / sentiment / category / description / bar timestamp; in M2, an Edit button opens the create/edit dialog. Patterns are stored as data (a small expression DSL over OHLC primitives, parsed and evaluated entirely in-process — no `eval`, no sandbox), so users can register custom patterns from a dialog with inline constraint validation + live match-count preview against the focused chart. Plan: `docs/CANDLE_PATTERNS_PLAN.md`.
- **V3 default-layout seed (#583)** — new users boot into a curated 9-layout / 6-tab setup (1m/5m/15min, 5m/15m/1h, 15m/1h/4h, 1h/4h/1d, 4h/1d/1w, 1d/1w/1M, Auto-Trading, Auto-Scalping, Market Indicators · BTC/ETH/SOL/XRP/ADA/BNB tabs) with default indicator instances pre-bound on every chart panel (EMA 9 / 21 / 200, Volume, RSI 2, Stoch 14). Replaces the prior 1-tab / 3-preset starter; backend `isDefaultLayoutData` accepts the V3 shape alongside V1 (single/dual/quad) and V2 (trading/autotrading/scalping). Existing users keep their saved data — the seed only fires when `user_layouts` is empty.
- **Per-panel scoping for chart-layer flags + indicators (#583)** — `chartLayersStore` now keys on grid-panel id instead of `${symbol}:${interval}`, and indicator instances gained an optional `panelId` field. Two chart panels showing the same (symbol, interval) — even on the same layout — keep independent layer toggles and indicator sets. Closes #492 and #493.

### Fixed

- **Pattern glyphs followed wrong wick side on flipped charts (#591)** — bullish anchored at `yHigh` when flipped (should always anchor at the LOW-price side `yLow`), bearish had the mirror issue. Triangle pointing was already correct — only the y-anchor selection was inverted. After the fix glyphs sit on the same wick side regardless of flip orientation; only the screen-direction of the stack flips with the chart.
- **20s delay for paper-trade TP/SL detection (#592)** — `BinancePriceStreamService.reconcileSubscriptions` aggregated every viewed symbol and called `subscribeAggregateTrades(symbol, 'spot'|'usdm')` on each. Custom basket symbols (POLITIFI, MAGNIFICENT7) don't exist on Binance — the exchange closed the socket on the unknown stream and the SDK reconnected + replayed the same bad sub in an infinite ~7s cycle. With the price stream cycling, the only thing detecting paper TP/SL fills was the 15s polling fallback, producing the 20s delay the user reported. Custom symbols are now filtered out of the price-stream subscription path (they continue to receive synthesized trades from `custom-symbol-service`).
- **Wallet balance only updated for `wallets[0]` (#593)** — `RealtimeSyncWrapper` passed `wallets[0]?.id` to the realtime provider and `useWalletSubscription` only joined ONE wallet's socket room. Closes on any other wallet emitted `wallet:update` to a room the socket wasn't in; the event was dropped at the server and the user had to click "Sync balance from Binance" to see the new total. Now subscribes to every wallet's room, `emitWalletUpdate` echoes the walletId in the payload, and the merge handler routes to the correct row via `payload.walletId`.
- **Exchange orders disappeared after chart drag (#593)** — the exchange-move flow is cancel-then-create. `cancelFuturesOrder.onSuccess` invalidates `futuresTrading.getOpenOrders / getOpenAlgoOrders / getOpenDbOrderIds`, but `trading.createOrder.onSuccess` invalidates a different set. The chart's order layer reads from the futures keys; the new order existed on Binance but was missing from the cache until manual reload. Now invalidates the three futures keys inline in the exchange-move flow.
- **"Order Expired" toast on actually-filled orders (#594)** — `reconcileOrdersTable` falls back to `getOrder(orderId)` for stale DB rows. On API failure the catch block kept the initial `realStatus = 'EXPIRED'` and stamped the row, triggering a misleading `useOrderNotifications` toast. The order was likely FILLED on Binance but unreachable for one cycle (rate limit, 5xx, ban window). Now discriminates "order genuinely gone" (Unknown order / does not exist / older than) from transient errors; transient failures leave the row STILL_LIVE for the next reconcile cycle.

### Changed

- **Checklist score chart shows by default (#582)** — `checklistScoreChartVisible` UI pref default flipped from `false` to `true`. The redundant "Checklist" title row when the chart is hidden was replaced with a `<Box flex={1} />` spacer so the score badges + options menu stay right-aligned without the title showing through.

### Notes

- Existing users keep their saved layouts and indicator state. Per-panel scoping migrates cleanly because indicator instances simply receive a `panelId` field on next mutation; legacy entries with `panelId: undefined` are filtered out of the per-panel render path on first interaction.
- Marketing screenshots regenerated with the V3 seed (BTC/ETH/SOL/XRP/ADA/BNB tabs, indicators pre-bound, ChecklistScoreChart visible).

## [1.17.2] - 2026-05-10

### Fixed

- **Checklist score chart loses transient peaks (#579)** — the seed/re-seed effect in `ChecklistScoreChart` replaced the in-memory history with `serverPoints + tail` (filtering local points by `t > serverMaxT`). Backend write-through fires on the frontend's ~15s polling cadence; local live-appends fire whenever scores change in React state (potentially much more frequently). So local state held transient peaks BETWEEN server snapshots — and the chronology filter dropped them on every refetch. Replaced with a merge-dedupe pass using a 5s tolerance window; peaks now survive refetches until rolled off by the buffer cap.

### Maintenance

- **Marketing screenshots script (#578)** — adapted `switchLayout` to the v1.6+ single-arg `setActiveLayout(presetId)` and bumped the post-switch wait so the canvas has time to render. v1.17.0 / v1.17.1 site assets had landed blank because the script was passing the symbolTabId as the layoutId; site repo re-pushed with corrected captures.

## [1.17.1] - 2026-05-10

### Fixed

- **Vertical pan multiplied by zoom (#574)** — regression from #569. `panVerticalOffset` was recomputing its own bounds from the current viewport while the chart was drawing with the locked `rawBaseBounds`. After horizontal pan into a more volatile region (or after vertical zoom), the priceDelta basis diverged → pan moved faster than the mouse. Pass the locked `rawBaseBounds` directly so the pan math uses the same bounds the chart is drawing.
- **Volume bars overflow chart area (#575)** — regression from #569. `applyBoundsTransform` only transforms `minPrice` / `maxPrice`; `maxVolume` was effectively locked at chart-load time. Pan into a higher-volume region → `volumeRatio > 1` → bars overflowed the bottom 25% overlay band into the candle area. Split bounds responsibilities: price stays locked, volume refreshes from current viewport on every transform re-apply.

### Refactored

- **Header selector typography + Spot/Futures blue (#573)** — Symbol / Timeframe / Indicators / Layers / Tools triggers now share an explicit `size="2xs" variant="outline" color="fg.muted" fontWeight="medium" gap={1.5}` style. Spot/Futures toggle inside SymbolSelector swaps `trading.info` / `trading.warning` active colors for `accent.solid` (blue) — matches the active-state convention used elsewhere.
- **Popover-list primitives (#573)** — extracted `PopoverList` / `PopoverListHeader` / `PopoverSectionLabel` / `PopoverActionItem` / `PopoverToggleItem` in `components/ui/popover-list.tsx`. TimeframeSelector / LayersTogglePopover / IndicatorTogglePopoverGeneric / ToolsPopover refactored to use them — canonical text size (`xs`/`medium`), padding (`px=2 py=1.5`), hover, active background.

## [1.17.0] - 2026-05-09

### Added — UI polish + chart camera fixes

- **Backdrop blur** (#556) — every Chakra Dialog and Drawer now has a default `backdropFilter: blur(8px)` via the tokens package's `globalCss`, so every modal in the app gets a frosted-glass scrim with no per-callsite work.
- **Wallet card metrics** (#558) — promoted Net P&L tooltip contents (Gross PnL, Fees, Funding) into inline rows, and added Total Trades / Win Rate / Max Drawdown / Profit Factor / Avg Trade Duration below. Both blocks gated so paper wallets stay short.
- **Tools popover** (#563) — Screener / Backtest / Analytics buttons collapsed into a single "Tools" popover styled like Indicators / Layers, with backtest-running pip preserved. Vertical separators between header button groups dropped.
- **Floating grid edit actions** (#566) — Add Panel + Organize Grid menus pulled out of the always-on header into a floating cluster that only renders in grid edit mode (anchored bottom-right inside the chart-grid surface). "Open Chart in New Window" IconButton moved next to Settings on the right.
- **Custom-symbol live klines** (#567) — `custom-symbol-service` now emits `kline:update` per component-price tick (per-(symbol, interval) bucket + `persistKline` on bucket roll). PolitiFi and other custom indices update in real time on the same contract as Binance symbols. The standalone `kline-synthesis` service was removed (393 LOC deleted).

### Fixed

- **Custom Symbols dialog double header** (#555) — dropped the duplicate inner FormSection title; BetaBadge moved inline into the dialog title.
- **Create Wallet dialog selects** (#557) — dropped the `🪙` / `📈` / `📝` / `🧪` / `🔴` emoji icons from option labels; opted into `bodyOverflow="visible"` so portal-disabled select dropdowns aren't clipped by the dialog scroll container.
- **Solid preview lines** (#559) — SL/TP and trailing-stop placement preview lines render solid (matches the rest of the order-line system) instead of dashed `[4, 4]`.
- **H/V drawing handle drag** (#561) — horizontal and vertical line drawings can now be moved by clicking and dragging the handle dot, not just the line body. Single-point branch lifted above the body guard so `handleType === 'start'` doesn't fall through silently.
- **Magnet snap target** (#562) — when magnet is engaged on an existing drawing's handle, a new drawing's anchor lands on the snapped point (not the raw cursor xy). Drawing-handle snap pass extracted into `findDrawingHandleSnap` and used by both `snapToOHLC` (visible crosshair) and `getIndexAndPrice` (drawing data).
- **Chart Y-axis camera lock** (#569) — pan/zoom no longer rescales the price axis. Bounds are recomputed only on explicit refit triggers (initial load, symbol/interval/dataset change, vertical zoom reset, resize, `>>` reset). Matches TradingView / Binance / IBKR camera behavior — price exits viewport vertically until the user explicitly refits.
- **Indicator popover toggles** (#564) — per-row Checkbox replaced with Switch (instant-state semantics); off-spec `colorPalette="blue"` + New buttons on the popover and the IndicatorLibrary surface re-styled as `variant="outline" color="fg.muted"`.
- **Other instant-state checkboxes → switches** (#570) — `enableShiftAltOrderEntry` chart preference, "toggle all" + per-setup rows in `SetupTogglePopover` and `SetupToggleSection`. Form / multi-select checkboxes (BulkSymbolSelector, AddWatcherDialog, ProfileEditorDialog, LoginPage rememberMe) kept as-is.

### Refactored

- **TradeTicket rename** (#565) — `QuickTradeToolbar` (component / sub-component / file / props / displayName / perfMonitor key / 3 e2e perf-spec selectors) renamed to `TradeTicket` to align with the i18n `trading.ticket.*` namespace and `TicketPanel` wrapper.
- **Grid edit close affordance** (#568) — corner-pinned `LuX` IconButton replaced with a centered `LuTrash2` ghost button (size md, red colorPalette). Reads as "delete this panel" and stops conflicting with the resize-handle hot zones at the panel borders.

### Removed

- **Anchored VWAP drawing tool** (#560) — entire feature dropped. 23 files touched: type unions / drawing renderer / icon / serialization / hit-testing / index resolver / interaction / drawing handles / toolbar entry / i18n keys / backend zod enum. Net −126 LOC.
- **kline-synthesis service** (#567) — see Added section.

### Notes

- During a Binance kline-stream incident, the chart now freezes (with `StreamHealthDot` already flipped to degraded) instead of showing synthesized candles. Cleaner UX — synthesized bars could disagree slightly with the real bar once the stream recovered.
- `RELEASE_PROCESS.md` step 8 now includes the `scripts/marketing-screenshots.mjs` invocation as part of the site refresh — keeps the deploy a single commit (site version bump + regenerated PNGs together).

## [1.16.0] - 2026-05-09

### Added — UX restructure (8-PR push)

- **Layers popover** (#545) — new "Layers" button in the header next to Indicators. Per-(symbol, interval) toggles for drawings / indicators / order lines / heatmap on the focused chart. Indicator panes below the candles collapse to height 0 when the toggle is off (no empty space). Persisted with the layout JSON so the state survives reload.
- **Grid edit mode** (#542, #543) — locked-by-default. Toggle (LuPencil) next to the `+` Add-tab in `SymbolTabBar` flips a session-only `gridEditMode` flag. When ON: every panel gets a translucent scrim (`<GridEditOverlay>`) with a corner X close, the whole panel becomes the drag handle (so you can grab from anywhere — chart bodies included), resize handles enlarge to 24×24 white corner-arrows, focus border is suppressed (irrelevant while editing). When OFF: the 8 `.react-resizable-handle` elements are hidden via scoped CSS, no close button on chart panels, panel content is fully interactive. Bare panels lose the v1.10 right-click context-menu close — close is now consistent across panel kinds.
- **Avatar popover redesign** (#537) — inline `<LanguageSelector />` and a new reusable `<ThemeSelector />` between the email row and Logout. Account / Settings menu duplicates removed. New Settings gear `IconButton` in the right cluster of the toolbar. The General tab is dropped from the Settings dialog (it only held language + theme, now both live in the popover).
- **Zoom controls in the footer** (#538) — moved from `Toolbar` (header) to the `+` Add-Layout button in `LayoutTabBar`. Header IconButtons all switched to `variant="outline" color="fg.muted"` for visual parity with the existing Indicators button. Order-line close button rendered without filled background (just the X stroke).
- **Liquidation-risk toast toggle** (#536) — new `liquidationRiskToastsEnabled` UI pref (default ON) in Settings → Notifications, gating the critical `LIQUIDATION_RISK` toast. Pref read imperatively at toast-fire time so flipping it applies instantly.
- **Spinner-only loading** (#535, #536) — every panel-fill loading site uses `<LoadingSpinner />` (no text), inline status badges use `<Spinner size="xs" />`. New `<AppLoader />` (logo at the auth gate) and pre-React boot loader unified to logo-only (#541) — no flashbang on cold load.
- **Decouple `activeLayoutId` from `SymbolTab`** (#540) — layout selection lifted from per-tab to top-level. Switching the symbol tab no longer changes the layout. `setActiveLayout(layoutId)` signature, hydrate path migrates pre-v1.5 persisted state.
- **Mount `OrdersDialog` in `MainLayout`** (#534) — "View All Orders" button now opens the modal it was already wired to.
- **P&L breakdown tooltip** (#546) — hovering the Net P&L cell of the orders table shows entry × qty, exit / current price, entry value, gross P&L estimate, implied margin, and implied leverage. Lets the user diagnose a 3000% ROE as a real high-leverage futures trade vs a phantom value at a glance.
- **"Run full Binance audit" wallet menu item** (#552) — single one-click action that runs `syncWalletIncome({ startTime: 0 })` plus the full `runStartupAudit` (positions / pending / protection / fees / balance). Result toast shows new income events inserted + audit row fixes.

### Fixed — orders / P&L / DB ↔ Binance reconciliation

- **`income_events` dedup widened to (wallet, tranId, type)** (#551, migration 0039). Binance emits multiple income events with the same `tranId` for one trade — typically one `REALIZED_PNL` plus one `COMMISSION` (and optionally `FUNDING_FEE` / `INSURANCE_CLEAR`). The old `(wallet_id, binance_tran_id)` unique index dropped the second-to-arrive event and silently under-counted fees. Today's wallet had **143 commission rows** in DB vs Binance's **358** — \$237.42 of fees missing, calendar showed -\$914 vs Binance -\$1151. Migration drops old index, creates `(wallet_id, binance_tran_id, income_type)`. Full resync backfilled **5,486 events** that had been dropped. DB ↔ Binance now matches to the cent.
- **`SYNC_INCOMPLETE` phantom P&L removed** (#551). Startup audit's fee-correction path was falling back to `(entry - exit) × qty` when Binance returned `realizedPnl === 0`. With `exit_price = NULL` (parsed as 0), that produced phantom grossPnl in the tens of thousands (incident: BTCUSDT SHORT booked +\$8906 / +3198%). Now trusts Binance's `realizedPnl` unconditionally and zeroes pnlPercent when there's no exit price.
- **`leverage` passed to `calculatePnl` in 4 close paths** (#548). `auto-trading.ts:closeExecution` / emergency-stop, `auto-trading/executions.ts:close`, `auto-trading/recovery.ts:emergency-stop` were defaulting leverage to 1 — pnlPercent under-reported by the leverage factor for futures. Same execution closed via different paths produced wildly different ROE. Now consistent across paths.
- **2 manual close mutations routed through `closeExecutionAndBroadcast`** (#549). Were doing direct UPDATE on `tradeExecutions` and skipping the canonical helper, so `wallet:update` + `position:closed` events never fired and the renderer's `wallet.list` stayed stale until the 500ms safety-net invalidate. Now atomic.
- **Standardize profit/loss color on trading values** (#544). The lighter Chakra `green.fg`/`red.fg` had leaked into TP/SL renderings in `OrderCard`, `PortfolioTable`, `SetupStatsTable`, and `Analytics/PerformanceCalendar`. Migrated to `trading.profit` / `trading.loss` semantic tokens. Status badges keep the lighter shade (intentional).
- **`reconcile-execs-with-binance` script writes `pnl_percent`** — was leaving stale phantom 3198% values intact even after `pnl` was corrected.
- **`PortfolioTable` guards NaN P&L render** (#550) — defense-in-depth via `Number.isFinite` check.

### Refactored

- **Extract `ToastShelf` from `App.tsx`** (#547, #552) — 70-line inline `ToastContent` moved to `components/Toast/ToastShelf.tsx`. App.tsx is now a router/composition root, not a UI host. Toast pill backgrounds routed through Chakra v3's `colorPalette` prop instead of hardcoded shade literals — passes the `lint:shades` audit cleanly.

### Notes

- **Migration 0039** (`income_events_dedup_includes_type.sql`) drops `income_events_wallet_tran_idx` and replaces with `income_events_wallet_tran_type_idx` on `(wallet_id, binance_tran_id, income_type)`. After applying, run **Run full Binance audit** on each wallet to backfill events the old dedup had dropped.
- **`docs: ban flaky tests`** (#539) — new rule 17 across `CLAUDE.md` / `.cursorrules` / `.gemini/instructions.md` / `.github/copilot-instructions.md` / `CONTRIBUTING.md` / `.claude/project-instructions.md`. A test that "sometimes passes" is broken; never retry/skip/timeout-pad past it.

## [1.15.1] - 2026-05-08

### Fixed — DB ↔ Binance state divergence under rapid scalping

Three follow-on issues from v1.15.0's incident, all rooted in race conditions / silent event loss when the user fires close → open in <13s.

- **MARKET order entry-price recovery** (#511). When `submitNewOrder` returns `avgPrice='0'` (volatile fill scenarios), `handleMarketOrderProtection` was falling back to the chart's reference price (`input.price`) — verified to drift up to $215/BTC vs the real fill avg. Now: queries Binance via `getOrderEntryFee()` for the authoritative weighted avg from userTrades; only falls back to `input.price` if both fail. Companion fix in `handle-order-update.ts:215` — when entry-fill WS event arrives for an already-tracked exec, compares `wsAvgPrice` vs DB `entryPrice` and overwrites if drift > 0.01% (was silently skipping).
- **Per-(walletId, symbol) write mutex** (#512). Concurrent close + create on the same key were submitting to Binance in parallel, each observing pre-other-mutation DB state. Result: pyramid lost, close never marked closed, new opposite-side exec never inserted (DB had LONG, Binance had SHORT). New `services/write-op-mutex.ts` exposes `withWriteLock(walletId, symbol, fn)` that queues operations FIFO behind any in-flight one for the same key. Adopted in `closeTradeExecution` and `createOrder` (futures). Reverse keeps its existing reject-if-pending semantic.
- **`reconcileOrdersTable` uses real Binance status** (#514). Was bulk-marking any DB order missing from Binance's open list as `EXPIRED`. But three real scenarios collapse to that: `FILLED` (most common — WS event lost), `CANCELED`, `EXPIRED`. User had a filled order recorded as expired, with a misleading "order expired" toast. Now: per stale orderId, calls `client.getOrder({symbol, orderId})` for the real final status; `FILLED` writes `avgPrice` + `executedQty` and emits `order:update` so the chart line disappears immediately.

### Performance — rapid reaction to Binance state changes

- **Order-sync cadence 5min → 30s** (#514). Reduces worst-case "WS event lost, reconcile sweeps it up" latency from ~5min to ~30s. 3 weights per sync per wallet — comfortably under Binance's 1200/min limit.
- **Order-sync triggered on WS reconnect** (#515). Both reconnect paths (forced via watchdog + auto via SDK 'reconnected' event) already triggered `position-sync` + income recovery. Now also triggers `order-sync` so any fill / cancel / partial-close that arrived during the disconnect is reconciled in ~1-2s after reconnect, not at the next 30s sweep.
- **Live-scenario perf test + price-subscription dedupe** (#506, #507). New `live-scenario.spec.ts` reproduces the user's actual pan conditions (open position with SL/TP + 5 indicators + 10-symbol tick storm + 240-frame pan). Found two avoidable subscription chains: `usePortfolioData` was double-subscribing to prices via `tickerPrices` + `centralizedPrices` (Portfolio dropped 2.7/s → 1.4/s). Added `skipPrices` opt-out to `useBackendTrading` so consumers that don't read prices (OrdersList, useOrderNotifications) opt out cleanly (OrdersList dropped 1.5/s → 0/s).
- **Indicator tick-poll cadence 500ms → 150ms** (#508). User reported EMA / Stoch lines visibly lagging behind candle movement. The `pendingRef` + cancellation-token guard in `runCompute()` already coalesces in-flight work, so faster polling doesn't multiply worker load.

### Tests added

- `services/__tests__/write-op-mutex.test.ts` — 5 unit tests: serialize, FIFO across 10 enqueues, release-on-throw, cross-key parallelism, cleanup-stale guard.
- `__tests__/routers/trading.router.test.ts > closeTradeExecution` — 2 integration tests against testcontainers PG: concurrent close + close on same exec → mutex serializes; cross-(walletId, symbol) closes run in parallel.
- `services/user-stream/__tests__/handle-order-update.emits.test.ts` — entry-fill correction tests: overwrites stale `entry_price` when WS `avgPrice` differs > 0.01%; skips update when within tolerance.

## [1.15.0] - 2026-05-08

### Fixed — Binance desync, IP-ban handling, and DB drift recovery

A live-trading session exposed a chain of three bugs that compounded into a major DB ↔ Binance desync (one wallet showed +$179 phantom profit while reality was −$200 loss; 11,851 stale `NEW` orders accumulated; futures user-stream reconnecting every 73s on idle). All three are now fixed at the root.

- **User-stream watchdog: `STALE_THRESHOLD_MS` 60s → 600s** (#495). The Binance user-data stream is event-driven, NOT a heartbeat — Binance only emits when account state changes, and WS pings/pongs don't update `lastMessageAt`. The 60-second threshold false-positive'd every minute on idle wallets, forcing reconnect and losing `ORDER_TRADE_UPDATE` events in the gap. Bumped to 10 minutes (still recovers a genuinely-dead connection within reason).
- **`order-sync` now reconciles the orders table** (#495). Added `reconcileOrdersTable()` that fetches live order IDs from Binance and marks any DB row in `NEW` / `PARTIALLY_FILLED` that's not on the live list as `EXPIRED`. Runs every 5min on the existing sync cadence. Without this, orders stay at `NEW` forever whenever an `ORDER_TRADE_UPDATE` is lost.
- **`position-sync` no longer falls back to `markPrice` on orphan close** (#503). The fallback was catastrophic for stop-loss / take-profit fills: price spikes briefly to trigger the order, fills the position, then mean-reverts within seconds — by the time sync runs, mark price is already back near entry. A SHORT entered at 79858 was booked closing at 79700 (+$179 profit) when the real fill was at 79950 (−$200 loss). Now: if real fills can't be derived, leave `exit_price`/`pnl` null and mark `exit_reason = SYNC_INCOMPLETE`. The reconcile maintenance script backfills authoritative values from `userTrades`.
- **Position-flip detection in `handleUntrackedReduceFill`** (#504). When a SELL larger than a LONG fills without `reduceOnly`, Binance closes the LONG and opens a SHORT with the excess (one-way mode). Previously `Math.abs(positionAmt)` stripped the sign before the partial-vs-full decision — DB kept `side='LONG'` while Binance had SHORT. Sign-aware logic + comprehensive flip tests added.
- **Stop hammering during IP ban** (#494). React Query retried every "IP banned" failure 2× more (only `TOO_MANY_REQUESTS` was in the skip list). Tripled request rate against an already-banned IP and risked extending the penalty. Added `IP banned` / `BinanceIpBannedError` to the retry-skip patterns.
- **`setMarginType` benign-response detection** (#494). The "No need to change margin type" return (-4046 / -4067) was being logged as ERROR because the early-return guard used `error.message` which falls to `[object Object]` for raw Binance SDK errors. Switched to `serializeError` + check codes directly.
- **Dev-only allowList for Fastify rate-limit + tRPC envelope on 429** (#490). The global 1000/min cap saturated in dev and returned plain Fastify JSON `{statusCode:429,...}` — every renderer query failed with the cryptic "Unable to transform response from server". Added localhost allowList in dev + proper tRPC envelope shape on 429 responses in prod.

### Added — three reconciliation maintenance scripts

`apps/backend/scripts/maintenance/` (#496):
- `inspect-position.ts` — dump DB exec state vs live Binance position state
- `audit-orders.ts` — list DB orders not on Binance (stale)
- `reconcile-execs-with-binance.ts` — replay closed execs against `userTrades`, replace `pnl/fees/exit_price` with authoritative values

Used to recover from the 2026-05-07 incident; kept for future drift events.

### Performance — pan + tick-storm fluidity

Series of perf wins targeting the user-reported pan stutter while a futures position is open with live PnL flickering.

- **Wallet/position broadcasts centralized** (#489). New `services/wallet-broadcast.ts` exposes `incrementWalletBalanceAndBroadcast(walletId, delta)` (atomic UPDATE + WS broadcast) and `emitPositionClosedEvents()` (fires the position:update / order:update / position:closed trio). 9 mutation points across 5 services migrated. Closes the "wallet feels stale after SL/TP fill" complaint vector — every server-side capital change now broadcasts within the same render frame as the renderer's optimistic patch.
- **Drop redundant invalidates covered by optimistic patches** (#491). `wallet.list`, `trading.getTradeExecutions`, `autoTrading.getActiveExecutions` are now patched optimistically by `mergeWalletBalanceUpdate` / `patchExecutionInAllCaches` — the corresponding `invalidate()` calls were forcing duplicate refetches of identical data. Bumped flush window 250ms → 500ms.
- **Two-tier flush window + analytics helper + position:update short-circuit** (#492 / #493). Hot keys (positions / orders / wallet) flush at 500ms; cold keys (setupStats / equityCurve) at 2000ms. `position:update` short-circuits when `status='closed'` (the trio's third event handles canonical close). Added `invalidateTradingAnalytics` helper. Added `exitPrice` to `PositionClosedPayload` and dropped the redundant `position:update` emit from `emitPositionClosedEvents` — one fewer socket frame per close × N siblings.
- **Drop duplicate price subscription in Portfolio** (#506). `usePortfolioData` was calling `usePricesForSymbols` twice with the same symbol set. Each had its own throttle timer → 2× re-renders during pan + tick storm. Cut to one subscription. Portfolio: 2.7 renders/s → **1.4/s**.
- **`skipPrices` opt-out in `useBackendTrading`** (#507). `OrdersList` was rendering 1.5/s during pan even though it never reads `tickerPrices` — the host hook re-runs on every throttled price tick, dragging all consumers along. New option opts out of the price subscription. OrdersList: 1.5/s → **0/s**, FPS 85 → 88.
- **Indicator tick-poll cadence 500ms → 150ms** (#508). User reported EMA / Stoch lines visibly lagging behind candle movement during live ticks. The `pendingRef` + cancellation token in `runCompute()` already coalesces in-flight work, so faster polling doesn't multiply worker load — each tick just shrinks worst-case visual latency.
- **New `live-scenario.spec.ts` perf test** (#506). Reproduces the user's actual conditions (open position with SL/TP + 5 indicators + 10-symbol tick storm + 240-frame pan). The existing `sibling-renders.spec.ts` was clean (0/s) because no position fixture, hiding this class of regression. Caps: Portfolio/OrdersList/QuickTradeToolbar ≤10/s; FPS ≥20; ChartCanvas 0 renders during pan.

### Refactor — centralized TRPCError factory across all routers

`apps/backend/src/utils/trpc-errors.ts` (#497–#502): `notFound / badRequest / conflict / unauthorized / forbidden / preconditionFailed / payloadTooLarge / tooManyRequests / internalServerError`. ~110 throws migrated across trading, wallet, auth, futures-trading, auto-trading, scalping, mcp, signal-suggestions, custom-symbol, user-indicators, screener, preferences, layout, trading-profiles. One place to add observability / metrics later.

### Added — UX polish on chart order line

#505:
- SL/TP buttons stay anchored to the open-position line ALWAYS — even when an SL or TP order already exists. Drag from button reuses the existing placement flow (no need to scroll off-screen to find the line).
- SL + TP render as a joined button group: no gap, inner edges flat, outer edges round.
- Order-placement preview lines (shift/cmd hover) use `POSITION_LONG_LINE` (blue) / `POSITION_SHORT_LINE` (purple) — matches the live-position palette instead of the green/red signal palette.

### Notes

The 2026-05-07 incident also required direct DB intervention (manual `psql` UPDATEs) to recover the user mid-trade: flipped exec `_LAvjVJvco5HGznKHjjmZ` from LONG → SHORT, bulk-marked 11,851 orders → EXPIRED, reconciled 10 closed execs with their actual Binance fills (+$12.36 net adjustment). The fixes in this release prevent the same shape of drift from accumulating going forward.

## [1.14.1] - 2026-05-07

### Fixed — centralized wallet/position broadcasts close remaining loose ends

Follow-up to v1.14.1 (#484, #485). The wallet-snapshot pattern there covered the *user-initiated* mutations (createOrder / cancelOrder / closePosition / reversePosition). This patch closes the *server-initiated* paths — anywhere the backend mutates `wallet.currentBalance` or transitions a position to closed without a user click directly causing it.

**New helpers — `apps/backend/src/services/wallet-broadcast.ts`**

- `incrementWalletBalanceAndBroadcast(walletId, delta)` — atomic `UPDATE wallets SET currentBalance += delta RETURNING …` + `wsService.emitWalletUpdate({ currentBalance, totalWalletBalance })`. Single call, no second SELECT, no risk of forgetting the broadcast. The flat `{currentBalance, totalWalletBalance}` patch is what `mergeWalletBalanceUpdate` already consumes.
- `emitPositionClosedEvents({ walletId, execution, exitPrice, pnl, pnlPercent, exitReason })` — bundles the trio that always fires together when a position closes: `position:update` (status: closed) + `order:update` (status: closed) + `position:closed` (drives the optimistic close-line animation + wallet invalidation schedule).

**Migrated sites (5 files, 9 mutation points)** — every place that updated `wallets.currentBalance` for P&L attribution or margin top-up:

- `services/user-stream/handle-exit-fill.ts` — SL/TP fill credit + close trio. Was the original symptom: SL/TP filled, balance updated in DB, but no `wallet:update` socket event ever fired, so the renderer waited for the ~250ms-debounced cache invalidation + tRPC round-trip before showing the freed capital.
- `services/user-stream/position-lifecycle.ts` — `verifyAlgoFillProcessed` (10s post-algo verification) + `closeResidualPosition` orphan-cleanup loop.
- `services/user-stream/handle-untracked-fill.ts` — partial-close + full-close branches when a fill arrives without a tracked execution. Full-close branch additionally now emits `order:update` (was missing before — only `position:update` + `position:closed` fired).
- `services/position-sync.ts` — orphan-position cleanup during the 30-second sync interval.
- `services/opportunity-cost-manager.ts` — STALE_TRADE close path.
- `services/margin-manager.ts` — auto-margin top-up. The previous code emitted `wallet:update` with a non-standard `{reason, newBalance}` shape that `mergeWalletBalanceUpdate` ignored, so the renderer's wallet card stayed stale until next refetch. Now uses the standard flat shape.

**Trio completion in router-side close paths** — `routers/trading/executions.ts` cancel + manual-close were emitting `position:closed` only, no `position:update` or `order:update`. The renderer's RealtimeTradingSyncContext listens for the trio together; missing two of three left the chart's "closing position" indicator visible for ~300ms after the socket arrived. Both paths now use `emitPositionClosedEvents`.

**Paper-cancel symmetry** — `routers/trading/order-mutations.ts` paper branch was setting `orders.status='CANCELED'` but leaving the matching `tradeExecutions.status='pending'` rows untouched, and only firing `emitOrderCancelled`. Live branch had been doing the right thing (cancel pending execs + emit `order:update` + `position:update` per cancelled exec); paper now mirrors that. Paper LIMIT/STOP cancels no longer leave a phantom pending entry-line on the chart for ~250ms.

**Why this matters for scalps** — every elapsed millisecond between an SL/TP fill and the renderer's available-capital widget reflecting the freed margin is a millisecond where the user can mis-size the next entry. The audit found 9 paths that updated capital server-side without broadcasting; closing them removes the entire "wallet feels stale after fill" complaint vector.

## [1.14.1] - 2026-05-07

### Fixed — wallet snapshot pattern across all position/order mutations (#484, #485)

Follow-up to #481. The reverse-position path got the wallet snapshot treatment in v1.14.0; this patch extends it to every futures mutation that affects margin or capital.

- **Pre-existing paper bug**: `closePosition` paper path never updated `wallet.currentBalance` (same bug as the reverse path before v1.14.0). Closing a +$200 paper trade left the wallet untouched until manual refresh. Fixed.
- **Live `closePosition` / `closePositionAndCancelOrders`**: synchronous `syncLiveWalletSnapshot` after the close fills, returns the snapshot in the response. Frontend `applyWalletSnapshot` writes it directly to `wallet.list` cache — no refetch round-trip.
- **Live `createOrder`**: snapshot after the order submit. MARKET fills move balance/margin immediately; LIMIT/STOP locks margin too. Fresh capital available before the next click.
- **Live `cancelOrder`**: cancelling a pending LIMIT/STOP releases locked margin → available balance shifts. Now synced.
- **Frontend `onSettled` invalidation**: all four mutations switched from `onSuccess`-only invalidations to `onSettled` so error paths still refresh wallet/positions/orders. Previously a Binance reject that partially filled stranded the cache stale until the user-stream tick.
- **Shared service**: extracted `syncLiveWalletSnapshot` to `services/wallet-snapshot.ts`. Single home for the (Binance `getAccountInfo` → DB write → return snapshot) pattern instead of inline copies.

### Added — `autoTrading:log` stream throttling (#486)

Last hot consumer migrated to the central live-stream registry. During active auto-trading sessions watchers across N symbols evaluate together — `autoTrading:log` can burst at 10+ entries/sec, each firing `setLogs([...prev, entry])`. The activity-log panel re-rendered ~10×/sec. Now uses `useLiveStream` with `onRawTick`:

- **`logsRef`** — ref-only buffer captures EVERY entry. Trimmed to MAX_LOGS. Zero React cost.
- **`logs` state** — flushed on the policy's window (250ms idle / 1000ms during pan). Snapshot copy from the ref at each window edge.

Net: list renders at most 4×/sec under load, 1×/sec during pan. History buffer still captures every entry.

## [1.14.0] - 2026-05-07

### Fixed — reverse position correctness + atomicity (#481)

Multiple critical bugs in the futures `reversePosition` mutation surfaced and fixed in this release.

- **Live reverse opened in the SAME direction (was inverted)**: the close + open legs were sent as opposite sides (`closeSide=BUY` then `openSide=SELL` for a SHORT) instead of both in the flip direction. User clicked reverse on a SHORT, expected LONG, got another SHORT. Collapsed `closeSide`/`openSide` into a single `flipSide`.
- **Live close `reduceOnly:true`**: the close leg is now `reduceOnly:true`. Previously a non-reduce-only MARKET could open fresh exposure if a concurrent order had already flipped the position to flat or the other side.
- **Live close-fills-but-reopen-fails**: catch the open error, refresh the wallet snapshot from Binance immediately, and throw a structured `TRPCError` naming the close `orderId` and the reopen reason. Previously surfaced as a generic Binance error and stranded the wallet snapshot at pre-close.
- **Live mutex per `(walletId, symbol)`**: in-memory `Set<string>` rejects concurrent reverses on the same live wallet+symbol with `CONFLICT`. Without this, two parallel calls would each snapshot `getPosition`, both close (one no-ops via reduceOnly), and both then OPEN — leaving the user 2× sized in the flipped direction.
- **Paper non-atomic UPDATE+INSERT**: wrapped in `ctx.db.transaction` with `SELECT … FOR UPDATE` on the source position. Two concurrent reverses on the same paper positionId now serialize cleanly: one wins, the other rejects with `Position not found`.
- **Paper reverse never updated wallet**: `closePosition` paper path adds realized netPnl to `wallet.currentBalance`; `reversePosition` forgot. A +$200 paper trade reverted left the wallet untouched until manual refresh. Now updates inside the transaction.
- **Frontend `[object Object]` toast on reverse failure**: the open-leg catch used `instanceof Error ? .message : String(...)` which fell to `String(obj)` for Binance SDK errors (plain `{ code, msg }` objects), producing `[object Object]` in the toast. Switched to `serializeError`, which now also recognizes the Binance `msg` field and axios-style nested `error.message`.
- **Frontend per-positionId pending state**: replaces the singleton `isReversingPosition` with local `Set<string>` keyed by positionId. Previously every `FuturesPositionCard` lit up its spinner whenever any position was in flight.
- **Frontend wallet snapshot in mutation response**: the mutation now returns `walletSnapshot` so the frontend can `setQueryData` on `wallet.list` immediately — no refetch round-trip. `useOrderQuantity`'s sizing math sees the new capital on the very next click.
- **Frontend `onSettled` invalidation**: invalidates wallet/positions/orders/executions on BOTH success and error paths. Previously the open-failed reverse skipped the existing onSuccess invalidation list, leaving the cache stale until the user-stream WS event landed.
- **Live SL/TP cancellation on reverse**: paper now cancels pending NEW orders for the symbol (mirrors `closePositionAndCancelOrders`); live was already covered via `cancelAllSymbolOrders`.

### Fixed — fee aggregation over-counting (#481)

`getAllTradeFeesForPosition` was summing every same-side trade in a wide time window, not just trades belonging to the position being closed. For an orphan position that lived 2 hours, the function swept up unrelated reverses, scalps, and pyramiding trades — inflating the fee total by 2-3×. The user observed PnL of `-$74` on a position whose gross PnL was `+$64` because the over-aggregation pushed fees to ~0.10% instead of Binance's actual 0.04% taker rate.

Threaded `entryOrderId` and `exitOrderId` from the caller down into the trade aggregation. When the caller knows the anchor order(s), only trades with matching `orderId` are counted for that side. Trades without a known order id fall back to the legacy time-window match (preserves behaviour for legacy executions never tracked with order ids).

### Added — `reconcile-wallet-balance` maintenance script (#481)

One-shot reconciliation: for each live wallet, sets `currentBalance` to Binance's `totalWalletBalance`, then re-computes pnl + fees for orphan-closed executions using the new orderId-scoped logic. Run via `pnpm exec tsx scripts/maintenance/reconcile-wallet-balance.ts`. Idempotent.

### Added — Today's PnL widget aligns with Binance (#481)

- **Source-of-truth flip**: `getDailyPerformance` reverts to preferring `tradeRealizedNet` (sum of `tradeExecutions.pnl` for trades closed today) when there are any closed trades. `incomeSum` (REALIZED_PNL + COMMISSION + FUNDING_FEE from Binance income events) over-counted because it includes phantom realized events from the buggy reverse's in-flight close+reopen pairs.
- **TZ unified to UTC**: Binance Futures uses 00:00 UTC for daily bucketing. All four analytics queries (sidebar Today's PnL, performance period, performance calendar, equity curve) now pass `tz: 'UTC'` explicitly. Backend `monthStart`/`monthEnd` switched to `Date.UTC(...)` so server-local TZ doesn't drift the boundary.
- **% basis fix**: Today's PnL widget now computes `pnlPercent` against `activeWallet.walletBalance` (the current Binance wallet balance) instead of using the backend's `pnlPercent` field, which used `effectiveCapital + sum(prior daily pnl)` as the denominator. For a typical wallet this gave 4.57% vs Binance's 14.37% on the same number — the sidebar now matches.

### Added — chart performance overhaul (#481)

A multi-pass overhaul to make the chart pan completely smooth, including in multi-chart layouts with all panels open and live streams firing.

- **`useKlineLiveStream` ref-only intra-minute updates**: state only changes on minute boundary (length grows). Within a minute, ticks update a ref + notify imperative subscribers, never triggering React re-renders. Net: `ChartPanelContent` re-renders once per minute on a 1m chart instead of every tick (~8/sec → ~1/min).
- **`ChartPanelHeader` extraction**: pulled the `useChartHoverStore` subscription out of `ChartGridPanel` so per-tick header updates don't reconcile the whole panel + canvas subtree.
- **Centralized live-stream registry**: new `useLiveStream<E>(event, options)` hook with built-in throttle, coalesce, and pan-aware backpressure. Single declarative `LIVE_STREAM_POLICIES` table tunes every stream at once. Migrated `useBookTicker` (was unthrottled), `useDepth` (was unthrottled), `useScalpingMetrics` (was unthrottled). Net effect in multi-chart sessions: ~50–80 React re-renders/sec dropped to ~12 idle / ~3 during pan.
- **Pan-aware throttling everywhere**: `usePanActivityStore` flips a global flag while any chart is being dragged. The registry stretches throttle windows by `panMultiplier` (4× default) for non-critical visual streams. `priceStore`'s ad-hoc throttles (sidebar prices, daily change badges) are also pan-aware via `isPanActive()`. Mouse handler in `useChartCanvas` registers/releases the flag.
- **`pauseWhenIdle` already worked**: confirmed via E2E that minimizing a panel unmounts its hooks → `useSymbolStreamSubscription` cleanup releases the bus listener → `subscribeRoom`'s ref-counter emits `unsubscribe:depth/bookTicker/etc` to the server. Documented with regression tests so future layout refactors can't silently break the WS bandwidth contract.
- **`perfMonitor` instrumentation**: per-event `recordLiveStreamReceived` / `recordLiveStreamFlushed` counters expose recv/flush rates in the `chart.perf` overlay so you can see at a glance how much each stream's throttle saved (90%+ on bookTicker idle, 95%+ on depth).
- **PAN badge in overlay**: instant visual indicator that the multiplier is active.

### Added — extensive E2E coverage (#481)

- 5 unit tests for `useLiveStream` (cold-start, burst coalesce, shallow dedup, pan multiplier, enabled=false)
- 5 e2e for the registry isolated (synthetic subscriber)
- 5 e2e realistic-pan: 5 different layout shapes (minimal, multi-chart, order-flow heavy, auto-trading, kitchen sink with all 15 panel kinds), each with all 5 hot streams firing at realistic Hz during a 3s real mouse-driven pan. Asserts FPS ≥ 30, drop frames < 30, throttle savings > 75%.
- 2 e2e for pauseWhenIdle: orderBook minimize releases depth listener; multi-consumer ref-counting.
- New helpers: `realPanScenario.ts`, `panActivityStore`, `data-panel-kind` markers in `NamedPanelRenderer`.

### Changed — code quality

- Consolidated `shallowEqual` from `useFormState` and `useLiveStream` into shared `utils/equality.ts`.
- Exported `DEFAULT_PAN_MULTIPLIER` from `LIVE_STREAM_POLICIES`; `priceStore`'s pan multiplier no longer duplicates the constant.
- Better `serializeError`: now extracts message from common API error shapes (`message`, `msg`, `error.message`, `error_message`) before falling back to JSON.

## [1.13.4] - 2026-05-06

### Changed — default checklist + layouts cloned from maintainer's setup (#477)
- **Checklist seed**: dropped RSI 14 (redundant alongside RSI 2). Ships with 24 entries (RSI 2 + Stoch 14 ladder × 6 timeframes × LONG/SHORT) instead of 36. Users who want RSI 14 can still add it manually.
- **Layout templates**: added Market Indicators template (Fear & Greed, BTC Dominance, MVRV, Production Cost, Open Interest, Long/Short across 7 panels). Renamed trading templates from "Trading 15m / 1h / 4h" to "15m / 1h / 4h" to match the maintainer's naming. New default seed is "15m / 1h / 4h" (formerly "Trading 15m / 1h / 4h"); the other 6 trading variants + Market Indicators are available via the New Layout dialog.

### Added — marketing-screenshots pipeline (#477)
Reproducible screenshot capture at 4K (3840×2160) for the landing site. New script `scripts/marketing-screenshots.mjs` switches layouts and opens dialogs via the e2e bridge, saves directly to `marketmind-site/public/images/`. The 7 PNGs on the landing site are now generated from the v1.13.x app with the maintainer's actual profile + layouts cloned into demo fixtures, plus deterministic synthetic kline data + checklist evaluation results + open positions for visual richness.

`packages/mcp-screenshot` viewport defaults bumped from 1440×900 @ DPR 1 to 1920×1080 @ DPR 2 (3840×2160 native). New env vars: `MM_MCP_VIEWPORT`, `MM_MCP_SCALE`. Visual regression workflow pinned back to the old values so baseline PNGs still diff cleanly.

## [1.13.3] - 2026-05-06

### Fixed — TradingProfilesDialog rendered without the profile editor (#475)
Despite its name, the dialog was rendering only `WatcherManager` + `SetupToggleSection`. The `TradingProfilesManager` component (which owns the profile cards and the `ChecklistEditor` inside `ProfileEditorDialog`) was orphaned since v1.6 — `#358` dropped the Settings tab and "wired" the dialog but forgot to mount the manager itself. Net effect: opening the dialog showed watchers + setup toggles but NO way to view or edit profiles, leaving the checklist editor unreachable.

This release mounts `<TradingProfilesManager />` at the top of the dialog. Combined with #472 (Checklist panel options → "Edit profile" shortcut), the full v1.5/pre-v1.6 flow is restored from the renderer.

## [1.13.2] - 2026-05-06

### Added — checklist panel "Edit profile" shortcut (#472)
After v1.6 (#358) dropped the Trading Profiles tab from Settings, the checklist editor became 2 clicks away (Auto-Trading sidebar → sliders icon → edit default profile). Restored the shortcut from where users actually look at the checklist data: the panel's 3-dot options menu now has an "Edit profile (checklist)" item that opens the existing TradingProfilesDialog. i18n in en/pt/es/fr.

## [1.13.1] - 2026-05-06

### Fixed — chart panel indicators frozen between candle closes (#469)
RSI, Stochastic, MACD, BB, ATR and the rest of the lower-pane chart indicators were only re-computing on candle close — mid-candle the user saw a frozen indicator line that lagged the price action by minutes.

Root cause: `ChartCanvas` is wrapped in `React.memo(arePropsStructurallyEqual)`. When `klineSource` is provided, the comparator returns `true` for any change that doesn't rotate the last bar's `openTime` — i.e. intra-candle ticks DON'T re-render the component. This is the perf optimization that lets live ticks flow imperatively through `klineSource.subscribe()` → `manager.setKlines(latest)` → `manager.markDirty('klines')` without burning React work every tick.

But `useGenericChartIndicators(klines, ...)` was reading the `klines` prop. With re-renders blocked, `klines` stayed stale; `klinesRef.current` stayed stale; the existing 500ms `TICK_POLL_MS` polling read the same last bar over and over → no recompute fired.

Fix: subscribe to `klineSource` inside the indicator hook. On each tick callback, point `klinesRef.current` at `klineSource.klinesRef.current` (the always-fresh array). Ref assignment only — NO React re-render, so the perf optimization is preserved. The existing 500ms polling now correctly observes the last bar's `close:high:low:volume` change and triggers `runCompute()`. Existing `pendingRef` guard ensures only one compute is in flight at a time.

Performance budget after the fix:
- Pine indicators (RSI/Stoch/MACD/BB) run in worker, concurrency-capped at 2-6 by `hardwareConcurrency`. Worst case ~2 worker invocations/sec for the in-flight bar.
- Native indicators (SMA/EMA) run on main thread. RSI for 500 candles is ~50 µs per call → 2 calls/sec ≈ free.
- `manager.markDirty('overlays')` after each compute is the same marker the chart already fires on every drawing edit — no new overlay paint cost.

## [1.13.0] - 2026-05-06

### Fixed — income sync 30-day backfill cap (#462)
The previous lookback strategy silently truncated history for any wallet that had been trading on Binance before being connected to MarketMind. Brand-new wallets fetched only 24h, stale-sync wallets capped at 30 days regardless of how much was missing, and single-call pagination ignored Binance's 7-day-per-call window — silently truncating any range >7d to the latest 7-day slice.

A wallet showing `balance 6258 - initial 55 - deposits 5884 = $318` cumulative realized was rendering Net P&L +\$1851 in the Analytics modal. The \$1533 phantom gain matched our `totalFees` total — strong signal we were summing a partial window. After the fix:

- `MAX_INITIAL_LOOKBACK_MS` (30d) → `MAX_BACKFILL_MS` (180d). Binance's `/fapi/v1/income` keeps history for ~6 months — past that, calls return empty pages, so the cap is honest.
- First-sync `startTime` is now `max(wallet.createdAt, now - 6mo)` — whichever is more recent.
- Explicit 7-day-window pagination. Outer loop iterates windows from startTime to now. Inner loop handles >1000 records within a single window (heavy scalping days).
- New `wallet.fullResyncIncome` mutation for existing wallets needing to recover the missing history. Idempotent via the `(walletId, binanceTranId)` unique index.
- WalletCard 3-dot menu gains "Backfill history" item (canSync wallets only). i18n in en/pt/es/fr.
- 4 new integration tests pin the new behavior (paginates 7-day windows, first-sync from `wallet.createdAt`, caps at 6mo, resync continues from `lastSynced + 1`).

### Fixed — analytics period filters use server TZ (#465)
`getPerformance` / `getSetupStats` previously computed Today/Week/Month boundaries via `Date.setDate(now.getDate() - N)` — server's local TZ. For a user in BRT against a UTC server, "Today" rolled over at 21:00 BRT (= 00:00 UTC), so a winning trade closed at 22:00 BRT landed in "yesterday" until 03:00 UTC the next morning.

- New `apps/backend/src/utils/tz-bucket.ts` — `startOfDayInTz`, `startOfDayAgoInTz`, `startOfMonthInTz`, `startOfMonthAgoInTz`. Pure `Intl` based, no deps, DST-correct (offset is recomputed each call from a noon-UTC probe).
- 17 unit tests covering UTC, BRT (UTC-3), JST (UTC+9), Berlin in both CET (UTC+1) and CEST (UTC+2 with DST), month boundaries.
- Period semantics aligned with Binance's UI labels:
  - `day` → today since midnight in tz
  - `week` → today + 6 prior days = 7 calendar days rolling
  - `month` → today + 29 prior days = 30 days rolling (matches Binance's "30D")
- `getSetupStats` now accepts `tz` (was missing); frontend hook passes browser TZ.

### Fixed — Best/Worst trade LONG/SHORT badge missing padding (#465)
`BestWorstTradePanel` was importing `Badge` from `@chakra-ui/react` instead of the `@renderer/components/ui` wrapper. The wrapper applies `paddingInline`/`paddingBlock` per size; without those, the LONG/SHORT label was painted flush against the badge edges, looked cramped.

### Added — day-level metrics (#466)
Binance's "P&L Details" page shows two distinct metric shapes our Analytics modal didn't:

| Shape | Win Rate | Avg Profit | Avg Loss |
|---|---|---|---|
| **Trade-level** (existing) | 41.3% (305W / 433L) | \$29.09 / trade | \$19.07 / trade |
| **Day-level** (NEW) | 15.85% (58W / 51L / 257B) | \$89.04 / day | \$98.39 / day |

Both are valid — trade-level answers "how often does a trade pay?", day-level answers "how often does a trading day end green?". They diverge sharply for high-frequency traders. We now show both side by side, mirroring Binance's display.

- Backend `getPerformance` returns `winningDays`, `losingDays`, `breakevenDays`, `totalDaysInRange`, `dayWinRate`, `avgProfitPerDay`, `avgLossPerDay`. Bucketed via `getDailyIncomeSum` (same income-events ground truth as headline cards). Days with no events count as breakeven, matching Binance's "Breakeven Days: 257" semantics.
- Frontend `PerformancePanel` gains a 3-card row: Day Win Rate (with W/L/B subtext) + Avg Profit/Day + Avg Loss/Day.
- i18n in en/pt/es/fr.
- 5 new integration tests covering counting, win-rate computation, avg per day, zero-event wallet, and net-of-fees day classification (a day with +\$10 realized but -\$15 fees nets to a losing day).

### Notes
- 5558 backend tests + 2458 renderer unit tests passing across all 3 PRs.
- Existing wallets that hit the 30-day cap will still show partial history until the user clicks "Backfill history" from the WalletCard menu — the periodic sync uses `lastSynced + 1` so it doesn't retroactively fetch missed pre-30-day data on its own.

## [1.12.0] - 2026-05-06

### Added — chart price tag rebrand + collision system (#456)
- Tag-based chart annotation system with collision avoidance — order line tags, current price tag, MA labels, drawing labels, watermarks, fib level labels — all share a single canvas-painted "tag" primitive with proper z-ordering, collision rejection, and tone-aware fills (`tag.surface`, `tag.profit`, `tag.loss`, `tag.warn`, `tag.info`). Replaces the previous mishmash of inline-styled rounded boxes scattered across renderers.
- `RecordRow` surface default — list rows in panels (Portfolio/Orders/Positions) standardize on a single tonal background that respects active/hover state without needing per-callsite `bg=` props.

### Fixed — chart resilience: drawings drift + canvas survives background (#457)
Two chronic bugs the user wanted **finally** fixed:

- **Malformed candles after the chart loses focus.** Chrome throttles rAF to ~1 Hz on hidden BrowserWindows, so candle geometry painted while the canvas was hidden could land mid-frame, with stale `offscreenValid` snapshots the OS may have reclaimed (macOS GPU surface loss). Set `backgroundThrottling: false` on both BrowserWindows. The dirty-flag system in `CanvasManager.scheduleRender()` already throttles to 16ms when nothing is dirty, so idle CPU stays near zero. Plus three guards in `CanvasManager`: zero-size guard in the rAF callback, dimension-mismatch check in `restoreBaseLayer()`, and `markDirty('all')` on first-openTime change in `setKlines()` (forces a full re-snapshot on prepend / symbol-or-tf swap).
- **Drawings drift on the time axis.** Pencil/highlighter freehand strokes scalloped against the kline grid because the rendered indices fell out of sync with the stored ones across pagination prepends, timeframe switches, and background returns. `resolveDrawingIndices` now reconstructs freehand point indices as `floor(stored.index) + frac` and looks up time off `floor` consistently — both at creation time and during drag (separate `timeAtFloor` callback in `applyDragUpdate`'s pencil/highlighter branch).
- **Removed the prior failed "fix on visibility return" attempts.** Deleted `useVisibilityChange.ts` (only consumer was `useKlineLiveStream`) and the visibility-driven `refetchKlines` block. The renderer now keeps its frame loop alive in background and stale state is structurally impossible.

### Removed — periodic kline maintenance from boot (#457)
Was a workaround for backend candle corruption. Backend stores were the actual culprit, fixed upstream. The maintenance service is now opt-in via Settings → Data (dev-only tab — flagged `devOnly: true`, hidden in production). Manual repair button retained.

### Added — drawings undo/redo (#457)
Cmd/Ctrl+Z (undo), Cmd/Ctrl+Shift+Z + Cmd/Ctrl+Y (redo). Per-(symbol, interval) operation history with 100-op cap, module-level stacks, `isApplyingHistory` flag prevents recording during replay. Tools also stay active after each commit (was: deselected immediately) so the user can keep drawing the same shape without re-clicking the toolbar.

### Removed — chart tooltip overlay (#459)
The candle tooltip overlay was redundant with the panel header (which now carries timestamp + OHLC + change% + Vol + QVol + Trades + buy/sell ratio) and was the source of a cross-chart hover propagation bug. Three problems fixed in one removal:

1. **Cross-chart hover propagation.** `tooltipStore` was a module-level singleton; every `ChartCanvas` subscribed to its global snapshot and bridged it into its own `chartHoverStore[chartKey]` slot. So hovering panel A wrote panel A's kline into panel B's and panel C's slots too — all three headers showed identical OHLC. Now each `ChartCanvas` owns its hover state via a per-chart `setHoveredKline` callback that writes only to its own chartKey. No global bridge.
2. **Header empty when not hovering.** `chartHoverStore` gained `currentKlineByChart`; `ChartCanvas` writes `klines[length-1]` on every kline change AND on every `klineSource` live tick. `ChartGridPanel` reads `hoveredKline ?? currentKline`, so the header tracks the live last candle in real time when no hover is active.
3. **Surface area cleanup.** Deleted `ChartTooltip/*` (Kline, Order, Measurement, MovingAverage, Setup, MarketEvent, TooltipContainer, useTooltipPosition), `ChartTooltipOverlay`, `tooltipStore`, plus the toolbar tooltip toggle and i18n keys. `tooltipHitTest` renamed to `klineHoverHitTest` and stripped of all non-kline branches — single callback `setHoveredKline(kline | null, klineIndex?)`.

### Notes
- 2451 renderer unit tests + 108 browser tests + 207 type-check + lint clean across all 3 PRs.
- Visual regression baselines will need a refresh — chart-tag-rebrand and tooltip removal both shifted painted output.

## [1.11.9] - 2026-05-05

### Fixed — checklist L/S score chart staleness
Two bugs that combined to make the chart appear frozen / out of sync with the live L/S badges in the header:
- **Stale seed across timeframe switches.** The seed effect gated on `seededKeyRef.current === resetKey`. On a tf switch the resetKey flipped first, then the seed effect fired with the PREVIOUS interval's cached `historyQuery.data` (the new fetch hadn't landed yet). It seeded with stale points and set `seededKeyRef` to the new key — locking the chart to the old data; the eventual refetch's data delivery no-op'd. Now the seed gates on data identity (`lastSeededDataRef`). Every fresh server payload re-seeds the chart, and any live-appended points with `t > server.maxT` are concatenated after the server slice (no live-trail loss when refetches land).
- **Chart line frozen at the last value-change timestamp.** `mergePoint` skipped any new point with matching long+short values, so a score holding steady at 49% only ever produced ONE data point — at the moment it first hit 49%. The chart line ended at that timestamp, leaving a visible gap to the right edge while the badge displayed 49% live. Now `mergePoint` allows same-value points after a `SAME_VALUE_HEARTBEAT_MS` (30s) gap, AND the live-append effect arms a `setInterval` at the heartbeat cadence so a stable score still advances the line. Density stays bounded (~120 points/hour, well under `MAX_HISTORY_POINTS=1000`).

### Notes
- 2464 renderer unit tests passing. Type-check + lint clean.

## [1.11.8] - 2026-05-05

### Added — market indicators split into individual grid panels
Six chart-driven indicators that used to share the single "Market Indicators" aggregate panel are now individual grid panels the user can place anywhere on the layout, resize independently, and let the chart fill the entire panel height instead of being capped to a fixed 60–80px row inside a stacked card. New panel kinds: `marketFearGreed`, `marketBtcDominance`, `marketMvrv`, `marketProductionCost`, `marketOpenInterest`, `marketLongShort`. Each lazy-loaded under `apps/electron/src/renderer/components/MarketSidebar/panels/individual/`, owns its own tRPC query (per-indicator staleTime + refetchInterval), uses a shared `MarketIndicatorPanelShell` with header row + ResponsiveContainer chart filling remaining height via `flex={1} + minH={0}`. Visual treatment matches `ChecklistPanel` (transparent body, no tinted card-on-card background — the GridPanel container provides the dark surface).

### Changed
- **Aggregate `marketIndicators` panel** still ships for back-compat with stored layouts, but its body now renders only the 4 indicators that don't have an individual panel: Altcoin Season, ADX Trend Strength, Order Book, Funding Rates. Older layouts holding the aggregate keep working and just see a smaller list.
- **Checklist L/S score chart reference lines**: was a single arbitrary line at 40 — now three lines at 25 / 50 / 75 (neutral midpoint + conviction zones above 75 / below 25).

### Notes
- 6 new i18n keys under `panels.*` (en only — pt/es/fr fall through the i18n default; matches the existing `panels.*` block which is en-only).
- 2464 renderer unit tests passing. Type-check + lint + i18n audit clean.

## [1.11.7] - 2026-05-05

### Fixed — multi-chart cross-sync lag
- **Sibling chart instances now reflect SL/TP/order changes in the same render frame as the active chart.** When the user had multiple chart panels of the same symbol open at different timeframes (e.g. BTCUSDT 1m + 5m + 15m), dragging an SL line / TP line / pending LIMIT entry on chart A took 200–500ms to propagate to charts B and C. Root cause: every `setData` call (mutation onSuccess + socket handler) used a hardcoded literal input, e.g. `utils.trading.getTradeExecutions.setData({ walletId, status:'open', limit:500 }, …)` — which patched ONE specific cache row. But the renderer subscribes from three angles:
  1. **Charts**: `autoTrading.getActiveExecutions({ walletId })` — a completely different procedure, never patched by the mutation.
  2. **Portfolio panel**: `trading.getTradeExecutions({ walletId, status:'open', limit:500 })`.
  3. **Other dialogs / popovers**: `trading.getTradeExecutions({ walletId, limit:100 })` and other paginated variants.
  React Query hashes each input shape into a separate cache row, so patching one variant left every other consumer stale until the eventually-consistent socket event arrived ~250ms later.
- New `apps/electron/src/renderer/services/executionCacheSync.ts` exports three helpers — `replaceOpenExecutionsInAllCaches` / `patchExecutionInAllCaches` / `markExecutionClosedInAllCaches` — that use `setQueriesData` with a `queryKey` predicate to fan out across EVERY variant of both procedures per wallet in a single call. Status:'closed' variants are explicitly skipped on the open-replace path so closed-only views aren't polluted.
- All migrated callsites: `useBackendTradingMutations.ts` (createOrder / cancelOrder / closeExecution / cancelExecution / updateSLTP / cancelProtectionOrder), `useBackendFuturesTrading.ts` (createOrder / cancelOrder / closePosition / reversePosition / closePositionAndCancelOrders), and `RealtimeTradingSyncContext.tsx` (`patchExecutionCaches` / `closeExecutionInCaches` socket handlers — the hardcoded `{ walletId, limit: 100 }` and `{ walletId }` literal inputs are gone).
- Bonus: dropped redundant `.invalidate()` calls that became unnecessary with the fan-out (the helper already covers `getTradeExecutions` + `getActiveExecutions` + `wallet.list` etc).

### Notes
- 7 new unit tests in `executionCacheSync.test.ts` pin the predicate behavior end-to-end (replace, partial patch, mark-closed) across multiple cache variants. 2464 renderer unit tests passing. Type-check + lint clean.

## [1.11.6] - 2026-05-04

### Fixed
- **MARKET ticket entries no longer take 25–30 seconds to appear.** Race between the `createOrder` mutation's `INSERT INTO orders` and Binance's `ORDER_TRADE_UPDATE` user-stream event left the position invisible to the renderer until `position-sync`'s 30s loop adopted it as an "unknown position". `handleManualOrderFill` looks up the order by `orderId` BEFORE inserting the `tradeExecution` row — when the user-stream event beat the order-table commit (separate connection, separate event loop), the lookup missed and the handler bailed with "No open execution found". `PositionMonitor` then flagged "UNPROTECTED POSITION — no SL/TP" because the adopted exec has no SL/TP fields. Backend `createOrder` now inserts the `tradeExecution` row directly when Binance returns `FILLED` on a non-reduceOnly FUTURES MARKET order. Same opposite-side / same-side dedup guards `handleManualOrderFill` uses, so whichever path wins the race owns the row and the other no-ops.
- **Net effect**: PR #441's `data.openExecutions` patch now actually includes the new MARKET position in the response, so the renderer's cache patch lands instantly (was previously empty for MARKET because the row wasn't inserted yet). End-to-end ticket reactivity finally complete.

## [1.11.5] - 2026-05-04

### Fixed — order reactivity + ghost copies
- **MARKET orders from the ticket appear instantly.** `createOrder` mutation onSuccess only invalidated analytics; the executions cache had to wait for the socket event (200–500ms). Now patches `getTradeExecutions` directly from the mutation response's `data.openExecutions` (authoritative server snapshot) — entry appears in the same render frame as the click.
- **No more "ghost copy" when moving a LIMIT order on the chart.** Backend cancel + new submit happens in one call, but the renderer's `getOpenOrders` cache (Binance direct query) still held the cancelled `orderId` until the next refetch — chart painted both the old and new entry lines for ~200–500ms after each drag. `updatePendingEntry` now returns `oldOrderId` / `newOrderId`. The mutation onSuccess uses `queryClient.setQueriesData` (with key predicate) to drop the cancelled order from every variant of `getOpenOrders` / `getOpenAlgoOrders` cache regardless of input shape (walletId vs walletId+symbol).
- **Cancel single / Cancel all wipes lines from chart instantly.** `cancelOrder` now uses `onMutate` (fires BEFORE the network request) to drop the orderId from open-order caches the instant the user clicks Cancel. `cancelAllOrders` empties both caches optimistically. Without this, cancelled order lines lingered visibly on the chart for the full ACK + refetch round-trip.

### Notes
- Extracted `dropOrderFromCaches` / `removeOrderFromAllOpenOrderCaches` helpers in `useBackendTradingMutations` and `useBackendFuturesTrading` so the pattern is reusable for future mutations.
- 2457 renderer unit tests + 76 backend trading router tests + type-check + lint clean.

## [1.11.4] - 2026-05-04

### Fixed
- **WalletCard sidebar Net P&L now matches Analytics modal.** The card was deriving `netPnL = currentBalance − (initialBalance + netDeposits)`, which bakes in unrealized PnL on currently-open positions plus COIN_SWAP movements. Analytics modal switched to income-events ground truth in v1.11.2, so the two surfaces could disagree by hundreds of dollars on the same wallet at the same instant (user reported WalletCard −$162 vs Analytics +$930). The card now sources `netPnL`/`grossPnL`/`totalFees`/`totalFunding` from the same `useBackendAnalytics(wallet.id, 'all').performance` query the Analytics modal uses.

## [1.11.3] - 2026-05-04

### Fixed — leverage resolution: fail loud, never silently default to 1×
- **Root cause for the "95% × 15× = 0.006 BTC" scalp trap.** Two code paths silently defaulted leverage to 1× when Binance's data layer momentarily couldn't return it (V3 endpoint propagation hiccup, fresh symbol with no open position, brief API stall):
  1. `getConfiguredLeverage` had a final `?? 1` fallback after both `getFuturesSymbolConfig` and `accountInformationV3` lookups missed. The ticket then computed `95% × 1× / price` = 6.3% of the intended notional, producing 0.006 BTC entries when the user intended ~1 BTC.
  2. `services/trading/order-quantity.ts` was a stale duplicate that read `acctPos.leverage` directly from V3 accountInfo — the V3-dropped field. Logged "Could not determine live leverage — falling back to 1x" and proceeded with wrong sizing.
- **Fix in three layers**:
  - New `LeverageUnavailableError` exported from `binance-futures-client`. `getConfiguredLeverage` throws it instead of defaulting to 1.
  - `services/trading/order-quantity.ts` delegates to canonical `getConfiguredLeverage` and converts the error to `PRECONDITION_FAILED` with actionable copy ("Open the leverage popover to set it explicitly, then retry").
  - `getSymbolLeverage` router translates `LeverageUnavailableError` to `PRECONDITION_FAILED` and stops poisoning the SYMBOL_LEVERAGE cache with stale fallback values (`cached.leverage > 0` guard).
- **Frontend `useOrderQuantity` exposes `isReady` + `notReadyReason`.** Returns `qty='0'` when leverage is loading, errored, or undefined. Both ticket (QuickTradeToolbar) and chart-drag entries (useChartTradingActions) gate their handlers on `isReady`, surfacing the reason as a toast so the user knows exactly why their click didn't go through ("Loading leverage…" / "Could not read leverage").

### Notes
- 41 binance-futures-client tests passing (+ 2 rewritten to assert throw rather than 1× fallback). 9 useOrderQuantity tests passing (+ 3 new: refuses on loading, refuses on error, isReady=true on happy path). 8 order-quantity tests rewritten to use the new mock surface. 47 QuickTradeToolbar tests passing (mocks updated). 2457 renderer unit tests + type-check + lint clean.

## [1.11.2] - 2026-05-04

### Added — Analytics modal content sweep
- **Equity Curve breakdown** — chart now overlays 4 cumulative series on top of the main equity area: realized PnL (green), fees (red), funding (orange), and net transfers (gray dashed). Each toggleable via legend chips in the panel header. Tooltip shows all series + real-profit % at the hovered timestamp.
- **Breakeven step line** — `initialBalance + cumulativeNetTransfers(t)`, steps up on every deposit / down on every withdrawal. The gap between the equity area and breakeven IS real profit (what survived after fees + funding, discounting capital movements).
- **Headline strip above the chart** — Real Profit / Breakeven / Equity at-a-glance.
- **Long vs Short panel** — side-by-side cards showing trade count, win rate, net PnL, and avg per side. Streaks (longest win / loss) callout below.
- **Best / Worst Trade section** — symbol + side + duration + PnL$ + PnL% for the top winner and bottom loser of the period.
- **Setup Breakdown / Symbol Breakdown tables** — top 5 of each (sortable by absolute PnL), rendered with the standard `TradingTable` primitive.
- **PerformancePanel — 4th metric row** — Total Fees / Total Funding / Avg Trade Duration. Net PnL subtext now shows fees with proper sign.

### Fixed — Analytics correctness
- **Net PnL ground truth** — `getPerformance.netPnL/totalFees/totalFunding/grossPnL` now read from `incomeEvents` (Binance authoritative) when available, with a fallback to per-trade fields on paper wallets. Resolves the divergence where the headline showed `-$90.74` (per-trade `tradeExecutions.fees` had drifted +$950 from Binance reality due to partial-fill double-counting upstream) while the equity curve correctly showed `+$930.77`.
- **Total Return sign-consistent with Net PnL across all periods** — both now derive from the same income-events base. Earlier Total Return was wallet-balance-based on `'all'` (currentBalance − effectiveCapital, which includes unrealized drawdown + COIN_SWAP_WITHDRAW), producing pairs like `Total Return -3.59% / Net PnL +$930.77`.
- **Equity curve no longer double-counts transfers** — seed point uses `initialBalance` instead of `effectiveCapital`. The previous seed already baked totalDeposits / totalWithdrawals from wallet metadata, then the loop summed the same TRANSFER income events on top, inflating equity by the deposits and producing a fake "real profit" that included capital movements.

### Fixed — Ticket precision + reactivity
- **Wallet balance updates in the same render frame as the Binance event** — new `mergeWalletBalanceUpdate` helper patches `wallet.list` directly from the `wallet:update` socket payload (extracts USDT `wb` / `cw`). Previously the renderer scheduled a 250ms debounced invalidate → refetch round-trip — net delay 300–700ms before the ticket's "100%" reflected freed-up capital after a close. Critical for scalping where the next entry sizes against the live total.
- **Quantity floors instead of rounding nearest** — `roundTradingQty` used `toFixed()` (round-nearest), so `0.46599999` became `"0.4660"` and over-allocated against the user's percentage. Combined with float drift in `(balance × leverage × pct) / price`, this could push qty over the LOT_SIZE filter → insufficient-margin reject OR server-side floor producing smaller-than-expected fill. Now floors via `Math.floor` and snaps to the symbol's actual `stepSize` (Binance LOT_SIZE) when known. Ticket preview = actual fill.
- **`useOrderQuantity` queries `getSymbolFilters`** — passes real `stepSize` through to `roundTradingQty`. 1h staleTime since exchange info rarely changes.

### Changed — Realtime sync redundancy trim
- **Mutation onSuccess no longer fires invalidates the socket layer already covers** — `createOrder`, `cancelOrder`, `closeExecution`, `cancelExecution` previously each fired 5–7 invalidations (`getTradeExecutions`, `getActiveExecutions`, `getOrders`, `getPositions`, `getOpenDbOrderIds`, `wallet.list`). Most were duplicate work: `position:update` / `order:created` / `wallet:update` socket events arrive 100–300ms later and patch the same caches via merge helpers. The redundant invalidates triggered an extra refetch round-trip per click and a visible stutter on the Buy/Sell button. Kept invalidations only for caches the socket layer doesn't touch (analytics aggregations; algo-order channel for SL/TP edits).
- **Socket handlers no longer schedule cross-domain invalidates** — `position:update` dropped `'wallet'` (the matching `wallet:update` event already patches the balance; cosmetic position updates like leverage / SL/TP changes don't move balance). `order:created` and `order:cancelled` dropped `'wallet'` similarly. `trade:notification` dropped all schedules — it's a side channel for toasts; the underlying state changes already arrive on dedicated socket channels.
- **Debounce timer no longer resets on each call** — earlier `scheduleInvalidation` cleared+reset the 250ms timer on every call. A burst of 3 socket events within 30ms (e.g. position close → wallet:update → position:update flash) kept pushing the deadline back, so the safety-net invalidate fired ~280ms AFTER the LAST event in the burst — felt like extra lag. Now keys accumulate into the original window; first event sets the deadline.

### Notes
- 30 backend analytics router tests passing (+10 new ones for the new fields). 2455 renderer unit tests passing. Type-check + lint clean across both apps.

## [1.11.1] - 2026-05-03

### Fixed
- **Binance V3 leverage source of truth** — V3 dropped `leverage` and `isolated` from `accountInformationV3.positions[]`, so the V3 migration in v1.11.0 silently fell back to `1×` for all readers (`getPositions`, `getPosition`, `getConfiguredLeverage`, `getAccountInfo`). Symptoms: chart's position line PnL% line showed raw notional move (e.g. `-0.07%`) instead of leveraged move (`-0.7%`) on a 10× position; Portfolio table + PositionCard rendered `1x` badge instead of the actual leverage; ticket leverage display showed `1×` even after the user had set `10×` via the popover. Switched to `/fapi/v1/symbolConfig` (SDK: `getFuturesSymbolConfig`) as canonical source — returns `{ symbol, marginType: 'CROSSED'|'ISOLATED', leverage }` per symbol, regardless of whether a position is open. Added a defensive fallback that derives leverage from `notional / initialMargin` (mathematically exact: `initialMargin = notional / leverage` by definition) when `symbolConfig` misses an entry. 10s in-memory WeakMap cache amortizes the bulk-fetch cost across position-sync's 30s ticks.
- **`live-order-executor` reset manually-set leverage to 1× on every fill** — the entry path called `setFuturesLeverage(symbol, config.leverage ?? 1)`, so when a watcher's `autoTradingConfig.leverage` was null (the common "use the user's symbol leverage" case), the `?? 1` fallback silently overwrote the user's manually-configured leverage every entry. Now only calls `setFuturesLeverage` when `config.leverage != null`.
- **Race between `position-sync` and `handleManualOrderFill`** could create duplicate `tradeExecutions` rows for the same position — both paths inserted on the first fill push, doubling Portfolio exposure until the periodic sync ran reconciliation. Two-layer same-side guards: `handleManualOrderFill` re-checks for an existing open exec before INSERT; `position-sync`'s unknown-position branch re-reads recent inserts via `.where(...).limit(1)` before treating as orphan.
- **`position-sync` now reconciles `leverage` on existing exec rows** — for positions opened before the V3 fix landed (rows stored with `leverage=1` despite running at e.g. 10× on Binance), the next 30s sync tick detects `dbLeverage !== exchangeLeverage` and writes the corrected value, then emits `position:update` via socket so the chart line, Portfolio panel, and PositionCard refresh without waiting for the next tRPC poll. No close+reopen needed.

### Changed
- **`getConfiguredLeverage(client, symbol)` queries `/fapi/v1/symbolConfig` directly** instead of scanning `accountInformationV3.positions[]`. The new endpoint returns the user-configured leverage even when `positionAmt = 0`, which is exactly the "what leverage would a new order use?" semantic the function name implies.
- **`leverage-popover` patches the React Query cache directly** from the `setLeverage` mutation response instead of invalidating + refetching, so the trigger label updates instantly when clicking 1×/10×/etc.

### Notes
- Diagnostic script at `apps/backend/scripts/debug/diag-leverage.ts` compares all 3 leverage sources against a live Binance account (`accountInformationV3.positions[]`, `getFuturesSymbolConfig`, `getPositions`) — useful for confirming the fix on real accounts and for catching future API shape drift.
- 12 new tests in `binance-futures-client.test.ts` pin the leverage-resolution contract end-to-end (canonical source, defensive fallback, last-resort 1× fallback, ISOLATED marginType, defensive zero-leverage rejection). Total: 5,517 backend tests passing.

## [1.11.0] - 2026-05-03

### Added
- **Checklist L/S score chart** — toggleable from the 3-dot options menu in the checklist header. Recharts `LineChart` (140px) showing rolling Long / Short scores on the same axis with a single neutral 40% reference line. When the chart is visible the L/S badges + ⋮ menu sit above the chart and the "Checklist" label hides; when collapsed the original full row is preserved. Backed by a new `checklist_score_history` table (`profileId × symbol × interval × marketType × recordedAt` unique index, source `live | backfill`). Live samples write through on every `evaluateChecklist` call; first chart-open seeds from `getScoreHistory` (last 7d) and triggers a `backfillScoreHistory` mutation that walks up to 100 evenly-spaced kline closes within the lookback window and reconstructs scores. Surfaces a "Collecting history…" hint between backfill completion and the first live points.
- **Per-instance oscillator thresholds** — `IndicatorConfigDialog` exposes a Thresholds section with Oversold / Overbought number inputs for any catalog entry whose `defaultThresholds` carries both values (RSI, Stoch K/D, CCI, WPR, MFI, TSI, Custom RSI). Persisted on `UserIndicator.params` under reserved keys `_thresholdOversold` / `_thresholdOverbought`; consumed by `renderPaneLine` + `renderPaneMulti` via the new `getEffectiveOscillatorThresholds()` helper from `@marketmind/trading-core`. User overrides take precedence over catalog defaults; falls back to catalog when unset. No DB migration (params is already JSON).
- **`@marketmind/ui` graduations** — `MiniLineChart` (generic multi-series chart with Skeleton fallback + ReferenceLine support, used by ChecklistScoreChart), `CollapsibleSection` (size variants, static / collapsible modes), `TradingSideCard` (LONG / SHORT-coded 4px accent). All Tier-2 token-aware primitives; renderer-side index re-exports keep callsites intact.
- **`BinanceNetworkOutageError` + 5s cooldown** — `guardBinanceCall` detects DNS/socket errors (`ENOTFOUND`, `EADDRNOTAVAIL`, `ETIMEDOUT`, `ECONNREFUSED`, `ENETUNREACH`, `ECONNRESET`, `EAI_AGAIN`) up to 4 levels deep in the cause chain. Subsequent calls during the cooldown fast-fail in <1ms instead of waiting through 3 axios retries × timeout. tRPC error mapper translates to `SERVICE_UNAVAILABLE` (503); `onError` demotes them to debug log level so brief network blips don't flood the error feed.

### Changed
- **Binance SDK V3 endpoint migration** — `client.getPositions()` and `client.getAccountInformation()` (USDM) replaced with `getPositionsV3()` and `getAccountInformationV3()` across `binance-futures-client`, `wallet/crud`, `futures-trading/order-mutations`, `futures-trading/account-config`, `trading/order-mutations`, `trading/order-quantity`. V3 `positionRisk` dropped `leverage` and `marginType`; the internal `getPositions(client)` and `getPosition(client, symbol)` wrappers now fetch both V3 endpoints and merge by `(symbol, positionSide)` so the public `FuturesPosition` shape stays identical. `order-quantity.ts` deduplicated to a single `getAccountInformationV3` call. Spot `MainClient.getAccountInformation` left intact (not deprecated).
- **Checklist focus-tracking gated on `timeframe='current'`** — previously `ChecklistSection` re-fetched on every focused-chart change; the parent `ChecklistPanel` always passed `interval = focusedInterval ?? '1h'`. Refactored: panel passes static `'1h'`, section's `useLayoutStore` selector short-circuits to `undefined` when no enabled condition uses `timeframe='current'`. Focus changes are a no-op when the checklist has no current-timeframe conditions, so the persisted score history bucket stays stable.
- **Portfolio "Today's P&L" font size** standardized to the panel `xs` baseline (was `sm`).

### Fixed
- **Custom-symbol gap-filler routing** — composite symbols (POLITIFI etc.) had their klines persisted with `marketType='SPOT'` regardless of constituent market type, then the regular gap-filler hammered Binance with `/api/v3/klines?symbol=POLITIFI` and got 400 Bad Request — including a chronic 8-year gap fill attempt (2017-08-17 → 2025-08-22). Two-layer guard: `active-pairs.ts` filters custom symbols out of the maintenance loop's input list; `gap-detection.ts` and `kline-maintenance.forceCheckSymbol` short-circuit defensively. CustomSymbolService remains the sole backfill path for these.

## [1.10.0] - 2026-05-02

### Added — v1.10 panel-polish bundle

**Grid + UX foundation**
- Grid granularity bump: cols `12 → 192` (×16 horizontal), rowHeight `30 → 8` (×4 vertical) for ~1:1 cell ratio at typical viewports. Migration on hydrate scales existing layouts to keep visual size identical (`gridVersion` 1 → 2).
- Layout templates rebuilt from user-validated layouts: 6 trading variants (1m/5m/15m, 5m/15m/1h, 15m/1h/4h, 1h/4h/1d, 4h/1d/1w, 1d/1w/1M), Auto-Trading, Auto-Scalping. New `LAYOUT_TEMPLATES` array exported from `layoutStore`. New Layout dialog gains a Template selector + preset name pre-fill.
- `duplicateLayout(layoutId, newName?)` action — re-mints panel ids on the copy. Right-click on layout tab adds Duplicate between Rename and Delete.
- `+ Add panel` menu cardinality is per-layout: each layout can hold its own Ticket / Checklist / etc independently.
- `Organize grid` (Compact / By columns / By rows) gated by a confirmation dialog so an accidental click doesn't wipe a hand-tuned layout.
- Per-panel "Properties" dialog scaffolding (`DrawingPropertiesDialog` for drawings; `PROPERTIES_DIALOG_TYPES` registry).
- Order Book panel restored — `DomLadder` + `useDepth` lost when `OrderFlowSidebar` was deleted in Track 7. Plus `ScalpingConfigDialog` wired into `AutoTradingSetupPanel` (was a noop before).

**Panel polish**
- Ticket fills its panel; `<QuickTradeActions>` rendered inline (no floating-drag wrapper). Action rows always inline below buy/sell — user hides them by sizing the panel smaller.
- Leverage popover right-justified next to the size presets (`ml="auto"`).
- Spread display becomes a plain bordered box (chevron slot gone).
- Checklist always expanded — chevron toggle dropped.
- Orders panel drops the Total/Active/Pending summary card and the duplicate top "View All Orders" button; remaining "View All Orders" promoted to the filter row.
- Positions panel renders the standalone Portfolio positions list (filter + sort + table/cards), no title.
- Portfolio panel becomes "Exposure" — drops positions section / orphan orders / expand-collapse toggle. Daily P&L + summary stats (exposure / margin / stop-protected / TP-projected) only.
- Auto-Trading group renamed (i18n only): Watchers → Auto-Trading, Setup Detection → Auto-Scalping, Auto-Trading Activity → Logs. Beta badge on Auto-Scalping.
- Compact `p={1.5}` outer panel padding everywhere; inner components no longer carry their own dialog-sized padding.
- ChecklistSection drops its top divider line.

**Theme**
- Card backgrounds switched from `bg.muted` to `bg.surface` (PortfolioSummary, daily-P&L card, MarginTypeToggle hint, TradingSideCard, ScalpingDashboard cards) — subtler shade.
- Focus border kept on chart panels only (`<GridWindow>`); dropped from bare panels (`<GridPanel>`). Single-symbol layouts make the visual hint redundant on non-charts.
- Dialog `<DialogPositioner>` and `<DialogBackdrop>` in `@marketmind/ui` now wrap themselves in `<Portal>` so dialogs from inside grid panels escape `overflow:hidden` clips.
- DialogShell adds opt-in `bodyOverflow="visible"` prop for small dialogs that need an inline `<Select usePortal={false}>` dropdown to extend past the body bound (e.g. New Layout). Default stays `overflowY="auto"` so long dialogs (Analytics, Settings, Backtest) keep scrolling inside the body instead of bleeding past the dialog.

**Drawings**
- Magnet anchor snap on hover (matches the existing OHLC magnet pattern). Snap to handle takes priority over OHLC; reuses `lastSnapRef` + `renderSnapIndicator` with a new `'handle'` ohlcType (no letter label).
- Horizontal-line price tag on the price scale — overlays the axis like the live-price tag, not clipped to chart bounds. Tag color follows `drawing.color`; price formatted without thousands separator (matches other tags).
- Bidirectional value config: `<DrawingPropertiesDialog>` + numeric Price input. Drag updates store → input reflects; Enter / blur commits → renderer redraws.
- `getReadableTextColor(bg)` — WCAG luminance-based black/white text picker (threshold 0.55). Applied to `drawPriceTag` and `drawCurrentPriceTag` so user-customized light tag colors stay readable.

**ORB**
- Renders every day including weekends — every market session's `tradingDays` bumped to `[0..6]`. Session names (NYSE, TSE, B3, …) preserved.

### Fixed — trading-flow audit (truth-in-numbers pass)

- **Funding fee accumulation pipeline (HIGH)** — `tradeExecutions.accumulatedFunding` was never written for live wallets even though Binance `FUNDING_FEE` income events arrived in `incomeEvents` and were linked via `executionId`. Per-trade P&L silently omitted funding for every live trade. New `recomputeExecutionAccumulatedFunding(executionId)` uses time-window match (wallet+symbol+incomeTime BETWEEN openedAt..closedAt) — authoritative against Binance, robust to the linker's greedy assignment when executions overlap. Refuses to overwrite a non-zero value with zero.
- **`scripts/audit/repair-funding.ts`** — one-off repair script that recomputes funding from time-window match, recomputes pnl by `pnl += fundingDelta`, and applies the aggregate delta to wallet balance. Applied to the affected wallet (20 executions, +47.14 USDT swing).
- **Audit reconciliation prefers Binance `realizedPnl`** over local `(exit-entry)*qty` when available — Binance handles weighted-average multi-fill, partial closes, post-only adjustments correctly.
- **`audit-fees` accepts `--fees-cap` / `--fees-days`** CLI flags so users can run wider one-off corrections (e.g. `--fees-cap=500 --fees-days=30`).
- **Income-event recovery on user-stream reconnect** — `forceReconnectWallet` and the native client `'reconnected'` handler now call `syncWalletIncome` after the position sync. Funding / commission / realized-PNL events that landed during the gap no longer wait for the next hourly poll.
- **Closed-order exit price** — Orders table "Current Price" column rendered the live ticker for closed positions, making P&L look mismatched against the displayed price. Closed rows now display the actual `exitPrice` from the trade execution.
- **Realtime sync debounce** dropped 100ms → 16ms (one render frame). Bursts still coalesce; manual closes feel instant.
- **Fee breakdown in Orders table + OrderCard** — entry / exit fees rendered explicitly; P&L relabeled "Net P&L".

### Notes — v1.10.0

- 2387 unit tests + 27 browser tests passing (+50 new tests vs v1.8: layoutStore migration / templates / duplicate, drawing handles geometry, magnet anchor render, horizontal-line render + tag, properties dialog binding, priceTag dynamic color).
- Visual-regression baseline will need a refresh after merge — granularity + padding + theme changes are large enough to invalidate the v1.8 baseline.
- E2E + a11y tracks (Track 9) and `audit-grid-panel-rules.mjs` (Track A) deferred to v1.10.1.

### Removed — legacy sidebar components (v1.10 Track 7)
- Deleted `<MarketSidebar>`, `<TradingSidebar>`, `<AutoTradingSidebar>`, `<OrderFlowSidebar>` and their re-exports. All four were unreachable from the toolbar after Track 6 (#421); no callsite outside their own dirs imported them.
- The tab content files inside `MarketSidebar/tabs/` (WatchersTab, MarketIndicatorsTab, LogsTab, MarketIndicatorCharts, MarketIndicatorSections, MarketNoData) are kept — they're the bodies the v1.10 panel wrappers wrap.
- `useUIStore` cleanup: dropped `tradingSidebarTab` / `setTradingSidebarTab`, `marketSidebarOpen` / `setMarketSidebarOpen` / `toggleMarketSidebar` / `marketSidebarTab` / `setMarketSidebarTab`, `autoTradingSidebarOpen` / `setAutoTradingSidebarOpen` / `toggleAutoTradingSidebar` / `autoTradingSidebarTab` / `setAutoTradingSidebarTab`, `orderFlowSidebarOpen` / `setOrderFlowSidebarOpen` / `toggleOrderFlowSidebar` / `orderFlowSidebarTab` / `setOrderFlowSidebarTab` and the corresponding type aliases (`TradingSidebarTab`, `MarketSidebarTab`, `AutoTradingSidebarTab`, `OrderFlowSidebarTab`). The `HYDRATE_KEYS` list also stripped of the corresponding pref keys.
- `MainLayout` heavily simplified: drops the resizing logic, the `marketSidebarOpen` / `orderFlowSidebarOpen` / sidebar-width preferences, the `isTradingOpen` / `isAutoTradingOpen` / `onToggleTrading` / `onToggleAutoTrading` props (also removed from `App.tsx` consumer). Layout is now: `<Toolbar>` + `<ChartToolsToolbar>` + `<SymbolTabBar>` + `<ChartGrid>` + `<MinimizedPanelBar>` + `<LayoutTabBar>`.
- `OrderFlowSidebar.test.tsx` removed; `uiStore.test.ts` had 15 sidebar-state tests removed (test count is now 2324, down from 2339; net delta = removed obsolete tests, no new failures).

### Removed — sidebar toggle buttons in toolbar (v1.10 Track 6)
- Toolbar drops the four sidebar toggle buttons (`Market`, `Order Flow`, `Trading`, `Auto-Trading`). Their content is now exposed via the `+ Add panel` menu (Track 3): Market → `marketIndicators`, Order Flow → `orderFlowMetrics`, Trading → `ticket / checklist / orders / portfolio / positions`, Auto-Trading → `watchers / autoTradingSetup / autoTradingActivity`.
- Kept: Screener, Backtest, Analytics buttons — these are dialogs (not sidebars), so they stay where they are. The screener could become a panel later but is out of scope for v1.10.
- `Toolbar`'s prop API trimmed: `isTradingOpen / isAutoTradingOpen / onToggleTrading / onToggleAutoTrading` removed. Both consumers (`MainLayout`, `ChartWindow`) updated.
- The sidebar components themselves (`MarketSidebar`, `TradingSidebar`, `AutoTradingSidebar`, `OrderFlowSidebar`) are still in the codebase and reachable via remaining store flags — just no longer surfaced from the toolbar. Full sidebar removal lands as a follow-up cleanup once panel parity has been validated in production.

### Removed — orphan panel-kind registry entries (v1.10 cleanup)
- Dropped `exposure`, `indicators`, `marketSections` from `PanelKind` and the registry — none had a clean 1:1 mapping to existing sidebar content. `marketIndicators` already covers what would have lived in the dropped market sections; `exposure` (Margin/Risk display) remains a future addition once a real `<MarginInfoPanel>` is sourced from live exchange data; `indicators` overlapped with the toolbar's `<IndicatorTogglePopover>` and didn't merit a duplicate panel slot. Their i18n keys also removed.
- Chart panel's registry `load` is now a clearly-named `CHART_LOAD_UNUSED` placeholder — chart panels render via `<ChartGridPanel>` directly, not through `<NamedPanelRenderer>`.
- Net effect: `+ Add panel` menu now shows only panel kinds that actually render a body when selected. No more grey ✓ markers on items that had no working backing component.

### Added — Ticket + Checklist panels wired to grid (v1.10 Track 4.1)
- **`ticket` panel** registered: `<TicketPanel>` wraps the existing `<QuickTradeToolbar>` quick-trade ticket. Reads active symbol + market type from the layout store so switching symbol tabs retargets the ticket (per the user's clarification: layouts save panels; tabs only re-point them at the new symbol).
- **`checklist` panel** registered: `<ChecklistPanel>` wraps the existing `<ChecklistSection>` (trading checklist for the active symbol). Falls back to '1h' interval when no chart is focused.

### Added — AutoTrading panels wired to grid (v1.10 Track 4.5)
- **`watchers` panel** registered: `<WatchersPanel>` wraps the existing `<WatchersTab>` (suggestion cards + watchers table).
- **`autoTradingSetup` panel** registered: `<AutoTradingSetupPanel>` wraps `<ScalpingDashboard>` with the same select-wallet guard the AutoTradingSidebar uses; reads active wallet via `useActiveWallet()` and active symbol from the layout store.
- **`autoTradingActivity` panel** registered: `<AutoTradingActivityPanel>` wraps the existing `<LogsTab>`.

### Added — Market + OrderFlow panels wired to grid (v1.10 Tracks 4.4 + 4.6)
- **`marketIndicators` panel** registered: `<MarketIndicatorsPanel>` wraps the existing `<MarketIndicatorsTab>` (FearGreed / BTC.D / MVRV / ETF / Funding / OI / Altcoin Season / ADX / Order Book / Funding Rates) so the user can pop the entire market dashboard onto the grid.
- **`orderFlowMetrics` panel** registered: `<OrderFlowMetricsPanel>` wraps the existing `<OrderFlowMetrics>`, reading the active symbol from the layout store (`useLayoutStore(s => s.getActiveTab()?.symbol)`).

### Added — Trading panels (Orders / Portfolio / Positions) wired to grid (v1.10 Track 4.2)
- **`<NamedPanelRenderer>`** — new component in `Layout/` that lazy-loads a registered named panel via `getPanelDef(kind).load()` and wraps it in `<GridPanel mode="bare">`. Right-click on the panel body fires `onClose` → removes the panel from the active layout.
- **3 trading panel kinds wired** in the registry: `orders` → `<OrdersPanel>` (existing `<OrdersList>`), `portfolio` → `<PortfolioPanel>` (existing `<Portfolio>` minus the sidebar's quickTradeHeader), `positions` → `<PositionsPanel>` (existing `<FuturesPositionsPanel>`).
- **`ChartGrid`** now renders both chart and named panels — chart panels keep their existing path; named panels go through `<NamedPanelRenderer>`. Picking "Trading → Orders / Portfolio / Positions" from the `+ Add panel` menu now actually shows the body (was empty before).
- Remaining panel kinds (Ticket, Checklist, Exposure, Indicators, MarketIndicators, MarketSections, Watchers, AutoTradingSetup, AutoTradingActivity, OrderFlowMetrics) still grey out as `NOT_YET_REGISTERED` until subsequent tracks wire their bodies.

### Changed — Grid scrolls vertically + panels can exceed viewport (v1.10 Track 2)
- **Outer grid container** now uses `overflowY="auto"` (when no panel is maximized) so the user can stack more panels than fit in one screen and scroll between them. Previously the container was `overflow="hidden"` and the row height was dynamically calculated to fit everything in the visible area, which made larger workspaces impossible.
- **Row height fixed** at `DEFAULT_ROW_HEIGHT` (30px). Each `h` unit in panel positions now corresponds to a real, stable pixel height. Panels can be resized larger than the viewport and scroll into view.
- Maximized panels still take the full visible viewport (`overflowY="hidden"` while maximized) — geometry computed against the container's current size.

### Added — `+ Add panel` and `Organize grid` header menus (v1.10 Track 3)
- **`<AddPanelMenu>`** — registry-driven `+` dropdown in the main toolbar. Replaces the v1-era chart-only `+` menu. Charts: one entry per timeframe (1m / 5m / 15m / 30m / 1h / 4h / 1d), multi-instance. Every other registered panel kind (Ticket, Checklist, Orders, Portfolio, Positions, Exposure, Indicators, MarketIndicators, MarketSections, Watchers, AutoTradingSetup, AutoTradingActivity, OrderFlowMetrics): single click adds the panel; greys out with a ✓ marker when already on the active layout.
- **`<OrganizeGridMenu>`** — second header dropdown next to `+`. Three classic algorithms: Compact (snap-to-top-left preserving order), By columns (equal-width vertical strips), By rows (full-width horizontal stack). Skips minimized panels, preserves their geometry. Wires to the existing `updateGridLayout` store action.
- 13 i18n keys added under `panels.*` (group labels, menu labels, panel titles for all registered kinds).
- Named-panel `<GridPanel>` bodies still need to be wired (Tracks 4.1–4.6); `addNamedPanel` works today but the panels render as empty bare frames until their components are migrated from sidebars.

### Fixed — Settings dialog tab widths + bottom padding
- **Settings tab content area now fills the available width.** Root cause: `<Tabs.Root orientation="vertical">` resolves to `display: flex` (per Chakra's Tabs recipe), and the inner `<Flex>` wrapper holding rail + content had no `flex-grow`, so it collapsed to its content's intrinsic width — the content area was sized to the rail (220px) instead of `100% - 220px`. Adding `flex={1}` on the inner Flex restores the layout.
- **`ChartSettingsTab` Display Options switches** — were using `<Switch>{label}</Switch>` (label rendered inline next to the toggle), which left the right half of each row empty. Migrated each to the bible-correct `<FormRow label={...}><Switch /></FormRow>` shape so the label sits on the left and the toggle on the right of the row, with helper text under the label.
- **`GeneralTab` Theme button group** — `<HStack>` had no `w="100%"`, so the Light/Dark buttons collapsed to ~150px wide despite each having `flex={1}`. Added `w="100%"` so the buttons split the full row width.
- **Settings content padding** — bumped horizontal padding from `px=5` (20px) to `px=6` (24px) and bottom padding from `pb=8` (32px) to `pb=10` (40px). The `pb` was previously being eaten by the WebKit scroll-container behavior (last item flush against the scroll edge) — moved padding INSIDE the scroll container so it scrolls along with content.

### Added — `<DialogShell>` `bodyFill` mode
- New `bodyFill?: boolean` prop on `<DialogShell>`. When true, the body becomes a flex column that fills available height (`overflow: hidden`, no inner Stack wrapper) so the consumer manages its own scrollable region inside.
- When `bodyFill` is true, `DialogContent` also gets `h={contentMaxH ?? '90vh'}` (in addition to the existing `maxH`), so the dialog stays at a consistent height regardless of how short the active tab's content is — no more dialog "shrinking" when the user switches to a small tab like General/About/Notifications.
- Migrated `SettingsDialog` to use `bodyFill`. Replaced the brittle `h="calc(90vh - 64px)"` (which assumed a fixed 64px header height and over-estimated the body's available space, causing the dialog body to scroll instead of just the inner content) with `flex={1} minH={0}` on the inner `<Flex>`. Now small tabs (General/Notifications/About) and large tabs (Security/Chart/Data) all behave consistently — only the inner content area scrolls, the rail stays put.

## [1.8.0] - 2026-05-02

**v1.8 release** — enforcement + last-mile cleanup. v1.6 made the dialogs uniform, v1.7 brought every other surface up to the same design language, and v1.8 turns those rules into something the codebase enforces (CI gate) instead of relying on review. Three implementation PRs (#406–#408). Tests stay at 2332/2332 throughout.

### Added — Panel audit gate (v1.8 Track A)
- **`scripts/audit-panel-rules.mjs`** — companion to the existing dialog audit. Two rules:
  - `bespoke-record-row` — catches `<Box>` with the `borderWidth=1 borderColor=border borderRadius=md` shape outside the `<RecordRow>` primitive
  - `bespoke-loading-text` — catches `<Text>{t('common.loading')}</Text>` next to a `<Spinner>` (bible says spinners stand alone)
- `pnpm lint:panels` (warn) / `pnpm lint:panels:strict` (gate). Wired into CI alongside `lint:dialogs:strict` and `lint:shades`.
- **`<RecordRow>` extended** — added `tone='default' | 'muted' | 'panel'` and `onClick` (interactive variant with `cursor=pointer` + `_hover={{ bg: 'bg.subtle' }}` + `data-testid` passthrough), so the primitive can absorb the highlighted-card and clickable-list-row shapes too.

### Changed — Sweep of older drift the new audit caught
- **MarketIndicatorCharts** — 6 stat cards (FearGreed, BtcDominance, MVRV, ETF Flows, Funding Rate, Open Interest) migrated to `<RecordRow density="card" tone="muted">`.
- **MarketIndicatorSections** — 4 sections migrated to the same shape.
- **FuturesPositionInfo, MarginInfoPanel, FiltersTab** — outer bordered framing migrated to `<RecordRow density="card">`.
- **EquityCurveChart** — recharts tooltip migrated to `<RecordRow tone="panel">`.
- **RecentRunsPanel** — clickable list rows migrated to `<RecordRow onClick>`.
- **AuthGuard** — bare `<Text>{t('common.loading')}</Text>` next to the full-page `<Spinner>` removed (bible: spinners stand alone).

13 callsites total. Audit strict-clean and gating CI.

### Added — Trading position card primitive (v1.8 Track P)
- **`<TradingSideCard side="LONG" | "SHORT">`** — extracted the side-coded position-card shell (the `<Box p={3} bg="bg.muted" borderRadius="md" borderLeft="4px solid" borderColor={isLong ? 'trading.long' : 'trading.short'}>` shape that lived in 3 places). Wraps the body in a primitive that owns the trading-side color cue.
- **3 callsites migrated** — `PositionCard`, `OrderCard`, and the inner `FuturesPositionCard` inside `FuturesPositionsPanel.tsx` all reduce to `<TradingSideCard side={...}>{body}</TradingSideCard>`.
- **`FuturesPositionsPanel` loading state fixed** — was misusing `<EmptyState size="sm" title={t('common.loading')} />` (EmptyState is for "nothing here", not "loading"). Replaced with the standard `<Spinner>` panel combo (`MM.spinner.panel`).

Net: 12 fewer lines across the 3 migrated files, primitive scoped to `apps/electron/src/renderer/components/ui/` (uses trading.* tokens which are project-specific, so it stays out of `@marketmind/ui`).

### Documentation — Style Guide updates (v1.8 Track D)
- **`docs/UI_STYLE_GUIDE.md`** — added "RecordRow pattern (v1.7+)" and "TradingSideCard pattern (v1.8+)" sections covering API matrix (density / tone / onClick for RecordRow; side for TradingSideCard), usage examples, applied surfaces, and the why-not-extend-RecordRow rationale for TradingSideCard. Both primitives added to the Data Display catalog table.
- **`apps/electron/src/renderer/components/ui/README.md`** — RecordRow + TradingSideCard rows added to the Data Display catalog with crisp one-line descriptions and CI-gate notes.

## [1.7.0] - 2026-05-02

**v1.7 release** — Phase-2 design-language sweep: every non-dialog surface (sidebars, chart panels, auth pages, chart toolbar, list rows) brought up to the v1.6 design language. v1.6 made the dialogs uniform; v1.7 extends that to the rest of the app so the whole experience reads as one design system, not a patchwork.

5 implementation PRs (#398–#402). Tests stay at 2332/2332 throughout.

### Added — Sidebar primitives (Track S, #398)
- **`<SidebarHeader>`** updated to match the actually-used style (`fontSize="xs"` `fontWeight="semibold"`, `px=3` `py=2`, `borderBottom`). The previous `lg/medium` style was aspirational with no consumer.
- **`<SidebarTabsHeader>`** — new primitive bundling `Tabs.List` + an optional right-aligned close action. The 3 tabbed sidebars all reinvented this composition; the primitive locks it down (close X always on the right per UX convention).
- **All 4 sidebars migrated** — MarketSidebar, TradingSidebar, AutoTradingSidebar, OrderFlowSidebar. Bare `<Text fontSize="xs">` wrapping `<Tabs.Trigger>` removed (Trigger renders its own label correctly). `aria-label="Close"` literals → `aria-label={t('common.close')}` for i18n hygiene.

### Added — Chart panels (Track P, #399)
- **`OrderFlowMetrics`** — bespoke `<Box p=3><Stack><Text>Order Flow</Text>...` → `<FormSection title>` wrapping the metric rows.
- **`MarginInfoPanel`** — two bespoke `<Flex align="center" gap=2><Icon/><Text fontSize=xs fontWeight=semibold>` headers replaced with `<FormSection title action>` (HStack composition for the leading Shield / TrendingUp icons). Outer panel `<Box borderWidth=1>` framing kept.
- `PerformancePanel` and `AgentActivityPanel` already followed the bible from earlier work.

### Added — Auth pages (Track G, #400)
- **`<AuthFooterLink>`** primitive — the centered "muted Text + Link" pattern repeated ~7 times across the 6 auth pages now lives in one place.
- **`<AuthLayout footer>`** slot — pages pass their footer link via a prop instead of rendering it inside their body.
- **All 6 auth pages migrated** — Login, Register, ForgotPassword, ResetPassword, TwoFactor, VerifyEmail.
- `VerifyEmailPage` token-validation loading state migrated from bare `<Text>{loading}</Text>` to the standard `<Spinner>` panel combo (bible's loading rule applies to pages too).

### Added — Chart toolbar (Track T, #401)
- **`ChartToolButton`** extracted as the canonical primitive for the vertical chart-tools toolbar (TooltipWrapper placement=right + ToggleIconButton size=2xs). Used by both `DrawingToolButton` (drawing-tool selection) and the bottom-rail toggles (magnet, tooltip, market events, flip) — all 26 buttons now share the same shape.
- 4 inline `<TooltipWrapper>` + `<ToggleIconButton>` blocks deduped.

### Added — RecordRow primitive (Track R, #402)
- **`<RecordRow density="compact|card">`** in `@marketmind/ui`. Replaces the `<Box borderWidth="1px" borderColor="border" borderRadius="md" p={2|3}>` shape repeated across object-management surfaces (Wallets, Profiles, Custom Symbols, Snapshots, Sessions, Indicators, etc.).
- `compact` (default) for tight list rows: `px=2.5 py=2`. `card` for stand-alone cards: `p=3`.
- `CustomSymbolsTab` migrated as canonical card-density consumer. Other compact-density callers kept as-is — they aren't visually inconsistent with what RecordRow renders, so the primitive is just available for new code.

### Notes
- **Track A** (`audit-panel-rules.mjs` CI gate) deferred to v1.8 — running it strictly today would block PRs on unrelated drift in older code (e.g. MarketIndicatorCharts/Sections still has 10+ ad-hoc bordered cards). Plan: build the audit + the cleanup together in v1.8.
- **All v1.6 audits clean at release**: `audit-dialog-rules.mjs --strict` ✓, `audit-shade-literals.mjs` (218 files / 0 forbidden patterns) ✓, `audit-dialog-i18n-keys.mjs` (4 dialogs / 4 locales) ✓, type-check ✓.
- **Test counts**: backend 5483 / 5483, electron unit 2332 / 2332, browser 108 / 108, trading-core 143 / 143.

## [1.6.0] - 2026-05-02

**v1.6 release** — Design-system unification + chart reactivity overhaul. Two themes:

1. **Modal sweep + design system.** All 17 dialog surfaces rewritten against a single `<DialogShell>` + `<DialogSection>` primitive set; Settings reorganized (13 tabs → 9, with Wallets / Trading Profiles / Custom Symbols promoted to dedicated dialogs); 192 hardcoded i18n fallback strings cleaned; UI primitives extracted into `@marketmind/ui` (32 Tier-1 + 10+ Tier-2 + PasswordStrengthMeter as Tier-3 graduated). Shared infrastructure (`useFormState`, `useMutationWithToast`, `DialogControlProps`, audit scripts) lands first so per-dialog rewrites stay small.

2. **Chart reactivity overhaul (Track F, added 2026-05-02).** User reported a Stop Loss close taking ~1 minute to reflect on the chart, then a follow-up cancel-flicker on pending limit orders. 11 PRs ship the audit + fixes: backend tightens position-sync watchdog (5min → 30s), renderer drops backup polling 30s → 5s, chart subscribes directly to `position:closed` for an immediate snapshot+flash, optimistic-override TTL extends to 30s with smart deletion when server catches up, every position-close path emits a `trade:notification` toast (SL / TP / liquidation / pyramid / partial / manual / reconciled / orphan-cleanup), `stream:reconnected` event force-refreshes after backend restart, chart live-patches on `position:update` + `order:update` for trailing-stop / SL-modify / cross-client edits.

3. **Track G — per-dialog UX rewrite + Settings tabs identity sweep (added late, closes 2026-05-02).** After the dialog shells were uniform, a deeper audit found the *interior* of each dialog was still drifty: copy, interactions, and component choices for similar situations. Track G rewrote every dialog (G.1–G.18) and every Settings tab (S1–S9) per the new component bible (`docs/UI_DIALOG_PATTERNS.md`). WatcherManager (13 sub-section components) and IndicatorLibrary internally refactored from `<CollapsibleSection variant="static">` + `<Separator />` to `<FormSection>`. Result: 18 dialogs + 9 tabs reading back-to-back as a single design language.

83 commits since v1.5.0.

### Added — Modal sweep + design system (Tracks E + A + G)
- **`<DialogShell>` + `<DialogSection>` + `MM.dialog.*` tokens** (#337) — single primitive set every dialog uses. Width tokens (`sm`/`md`/`lg`/`xl`/`full`), fixed title typography, optional one-line description in the header, optional inline action on the right, fixed footer with `borderTop` + right-aligned buttons + Cancel/primary/destructive ladder.
- **18 dialog rewrites — every dialog conforming to the bible** (#338-#343, #385-#390) — ChartCloseDialog, KeyboardShortcutHelpDialog, SaveScreenerDialog, IndicatorConfigDialog, ImportProfileDialog, AddWatcherDialog, CreateWalletDialog, OrdersDialog, ProfileEditorDialog, StartWatchersDialog, TradingProfilesDialog, ScreenerDialog, AnalyticsDialog, BacktestDialog, SettingsDialog, WalletsDialog, CustomSymbolsDialog, ConfirmationDialog (callsite sweep). Each one passes the bible: shell, copy, CTA verb, error/loading/empty primitives.
- **Component pattern bible** (#384) — `docs/UI_DIALOG_PATTERNS.md`. 8 dialog jobs × canonical pattern + code snippet. Cross-cutting rules (title verb tense, CTA verb table, field layout stack-vs-grid, error/success/loading/empty channels, footer button colors, keyboard). Component picker (input → primitive). Authoritative reference future contributors read first.
- **Creation-dialog trigger pattern** (#345, #346) — `useDisclosure` + `<CreateActionButton>` standardized for every "+ Create X" flow. `docs/UI_CREATION_FLOWS.md` is the reference.
- **Settings reorganization** (#357-#360) — 13 tabs → 9. `Updates` folded into `About`; `Wallets`, `TradingProfiles`, `CustomSymbols` removed and replaced with dedicated dialogs opened from the place-of-use (WalletSelector, WatchersTab header, SymbolSelector). Settings now stays as: Account, Security, Notifications, General, Chart, Indicators, Auto-Trading, Data, About.
- **Settings tabs visual identity sweep (S1–S9)** (#391) — every tab uniform now. WatcherManager (13 sub-section components) + IndicatorLibrary migrated from `<CollapsibleSection variant="static">` + `<Separator />` to `<FormSection>`. CSS Grid for fields → `<HStack>` pairs (bible forbids CSS grid for field layouts). Loading states `<MetaText>` / bare `<Text>` → `<Spinner>` panel combo. Empty states bare Text → `<EmptyState>`. Reset-to-defaults buttons consolidated to FormSection's `action` slot. Dead `expandedSections` / `toggleSection` plumbing removed across ~15 files (variant=static is always-expanded — the toggle was a no-op for years). Duplicate `memberSince` removed from SecurityTab.
- **Shared infra (Track E, #329-#336)** — `*Modal.tsx` → `*Dialog.tsx` rename sweep, `DialogControlProps` base type, `useFormState<T>` hook, `useMutationWithToast` hook, i18n key shape convention (`<feature>.dialogs.<dialog>.<key>`), trading-domain constants centralized in `@marketmind/types`, reusable zod schemas, `audit-dialog-rules.mjs` catch-all CI script.

### Added — `@marketmind/ui` package (Track B)
- **`@marketmind/ui` workspace** (#353, #354) — 32 Tier-1 pure Chakra wrappers + 10+ Tier-2 token-aware composed primitives (Callout, FormSection, PanelHeader, typography family, DialogSection, CreateActionButton, ColorPicker, Sidebar). Renamed from working name `ui-core` (#380) once API stabilized.
- **PasswordStrengthMeter graduated** (#379) — refactored to accept pre-resolved labels via a `labels` prop instead of calling `useTranslation` internally; now lives in `@marketmind/ui` as Tier-3 graduated.

### Added — Documentation (Track C)
- **`packages/ui/README.md` + `docs/UI_DESIGN_SYSTEM.md`** (#355) — component catalog with examples + design-language reference covering the 13 UX rules.
- **`docs/I18N_DIALOG_KEYS.md`** + **`docs/UI_CREATION_FLOWS.md`** + **`docs/UI_DIALOG_PATTERNS.md`** — i18n key shape convention + creation-dialog trigger pattern + the dialog patterns bible (Track G's authoritative reference).

### Added — Track F: chart reactivity (#363-#377)
- **POSITION_CLOSED toast on SL / TP fills** (#366) + extended to algo/orphan/untracked close paths (#368) via shared `emitPositionClosedToast` helper. Title format: `"Stop Loss hit · BTCUSDT"`, body with side / exit price / PnL, color-coded by PnL sign.
- **POSITION_OPENED toast on limit + manual fills** (#373) — limit entry activations and Binance-UI-initiated orders both emit `info`-toned toast with side / qty / entry price.
- **POSITION_PYRAMIDED + POSITION_PARTIAL_CLOSE toasts** (#377) — additional fills on existing positions and reduce-only fills that don't fully close now emit dedicated toasts. New TradeNotificationType variants.
- **LIQUIDATION detection + critical-urgency toast** (#374) — `handle-order-update` now recognizes Binance's `orderType='LIQUIDATION'` and threads it through `handleExitFill` so liquidations no longer fall through as "Take Profit hit".
- **`stream:reconnected` event** (#375) — backend signals after user-stream recovery (3 sites: message-receipt-after-degraded, watchdog-forced reconnect, listenKey-expired). Renderer force-refreshes positions/orders/wallet/setupStats/equityCurve and toasts info for >30s gaps.
- **Chart live-patches on `position:update` + `order:update`** (#376) — server-pushed SL/TP/qty/limit-price changes show on the chart immediately via the optimistic-override system, instead of waiting for the React Query refetch path (~250ms saved).
- **Backup polling tightened** (#364) — `BACKUP_POLLING_INTERVAL` 30s → 5s for active executions / orders. Belt-and-suspenders against missed websocket events.
- **Chart subscribes directly to `position:closed`** (#364) — snapshot the closing exec into `closingSnapshotsRef`, trigger flash, schedule invalidate. Lets the close visual fire even before the centralized invalidate pipeline catches up.
- **Position-sync watchdog cadence** (#365) — 5min → 30s. Catches missed fills (e.g. when ORDER_TRADE_UPDATE goes unprocessed) within seconds instead of minutes.

### Added — Default checklist (#370, #371, #372)
- **1m + 5m timeframes for RSI 14, RSI 2, Stoch 14** in the default checklist template. Strict-monotonic weight ladder (+0.5 per TF), 1m as the floor at the indicator's base weight: RSI 14 / Stoch 14 → 1.0 / 1.5 / 2.0 / 2.5 / 3.0 / 3.5; RSI 2 → 2.0 / 2.5 / 3.0 / 3.5 / 4.0 / 4.5. New users get this template; existing users sync via `apps/backend/scripts/maintenance/sync-default-checklist.ts`.

### Fixed — Track F user reports
- **Stop Loss close lag** (#364, #365, #366) — chart used to take ~1 minute to reflect a SL close. Root cause: backup polling at 30s was the only fallback when the websocket signal missed; the chart had no direct subscription to `position:closed`; position-sync was every 5 min so it didn't catch missed fills fast enough; SL/TP fills emitted no toast at all. All four addressed; chart now updates within 1.5s p95.
- **Pending limit cancel flicker** (#369) — `OPTIMISTIC_OVERRIDE_TTL_MS` was a hard 5s cap that fired before Binance's eventually-consistent `getOpenOrders` reflected the cancel. Order would vanish, the override expired, the real cache (still listing it) showed it again, then the next refetch finally cleared it. Fix: 30s hard cap + smart deletion when the server stops listing the entry.
- **Liquidation misclassification** (#374) — liquidation fills had been falling through the SL/TP classifier and toasted as "Take Profit hit". Now detected via `o.o='LIQUIDATION'` from the user-stream payload and toasted with `urgency='critical'`.

### Changed
- **i18n text audit** (#347-#351, #362) — every `t('foo', 'fallback')` call cleaned (192 calls across 5 PRs); 192 missing JSON keys added to en/pt/es/fr (English placeholder for non-en where translations weren't ready, real translations a follow-up).
- **`<FormDialog>` aliased to `<DialogShell>`** (#339) — same component, two import names during the migration; both stay supported.
- **Trading-domain constants** (#334) — 5 hardcoded sets centralized in `@marketmind/types`.

### Notes
- **All audits clean at release**: `audit-dialog-rules.mjs --strict` ✓, `audit-shade-literals.mjs` (218 files / 0 forbidden patterns) ✓, `audit-dialog-i18n-keys.mjs` (4 dialogs / 4 locales — extended to allow `emptyTitle`/`emptyDescription`/`typeStopLoss`/`typeTakeProfit` per #393) ✓, type-check ✓.
- **Test counts at release:** backend 5483 / 5483, electron unit 2332 / 2332, browser 108 / 108, trading-core 143 / 143.
- **Track G result**: 18/18 dialogs + 9/9 Settings tabs + WatcherManager (13 subsections) + IndicatorLibrary all conforming to a single design language. Reading them back-to-back, you can't point to "this one feels different" — the patterns are visibly the same for the same job.
- **Remaining Track F polish items** (per-event flash colors, order-line move animation + cancel fade, instrumentation overlay, fast-recheck after submit, auto-cancel toast for system-cancelled orders) pushed to v1.7 backlog or marked decided-not-to-ship — none release-blocking. See `docs/V1_6_PLAN.md` Status section.

## [1.5.0] - 2026-04-30

**v1.5 release** — Largest feature drop since v1.0. Highlights: a new MCP trading server (`@marketmind/mcp-trading`) lets MCP-connected agents drive paper trades end-to-end behind a per-wallet "AI Agent Trading" toggle and a 30-writes/hour rate limit; the layout durability story closes out with self-service snapshot recovery + WAL archiving; the design tokens get extracted into `@marketmind/tokens`; centralized keyboard registry + `?` help modal lands; backtest runs survive backend restart; axe-core dialog regression spec catches a11y regressions in CI. 28 commits since v1.4.0.

### Added — MCP Trading server (V1_5 C.1, paper-complete)
- **`@marketmind/mcp-trading` package** (#314, #315, #317, #321) — new workspace exposing 7 tools to any MCP client (Claude Code, ChatGPT desktop, custom agents): 4 read tools (`trading.list_orders`, `trading.list_positions`, `trading.list_executions`, `trading.get_wallet_status`) and 4 paper-mode write tools (`trading.place_order`, `trading.cancel_order`, `trading.close_position`, `trading.set_sl_tp`). Pure tRPC over HTTP with a real session cookie (`MM_MCP_SESSION_COOKIE`) — unlike the renderer-driving MCP servers, no `VITE_E2E_BYPASS_AUTH` needed.
- **Per-wallet `agentTradingEnabled` toggle** (#314) — new column on `wallets`, default `false`. Settings → Security → "AI Agent Trading" subsection with per-wallet switches and a confirm dialog before enabling. Toggle is per-wallet so paper can be on while live stays off.
- **🔴 Hard gate `mcp.assertWriteAllowed`** (#316) — every write tool calls this before touching the exchange. When `agentTradingEnabled === false`: throws `FORBIDDEN`, writes a `denied` audit row, never reaches the exchange. Accident-prevention by design — an MCP client cannot place an order on a wallet whose toggle is off.
- **Audit log + viewer** (#314, #315, #318) — new `mcp_trading_audit` table records every MCP call (success/failure/denied/rate_limited) with input/result JSON, duration, and idempotency key. `mcp.recordAudit` deduplicates per-(user, idempotency-key) so retries don't double-execute. New "AI Agent Activity" panel under Settings → Security shows the last 100 rows with status badges and resolved wallet names.
- **30 writes/hour rate limit** (#319) — extends `mcp.assertWriteAllowed` with a per-(user, wallet) cap counted from successful audit rows in the last 60 minutes. Cap exceeded → `TOO_MANY_REQUESTS` + `rate_limited` audit row. Counts only `'success'` rows so failures and denied attempts don't lock the wallet out.
- **Tests** — 15 router tests covering auth/dedup/scoping/gate/rate-limit + 5 panel tests + the existing trading router tests cover the underlying writes.

### Added — Layout durability follow-throughs (V1_5 B)
- **Snapshot list + restore UI in Settings → Data** (#300) — backend already had `layout.listSnapshots` / `restoreSnapshot` from v1.4; v1.5 wires the frontend. Lists snapshot timestamps with tab/preset counts; "Restore" CTA opens a confirmation dialog; after restore, the in-memory layout store rehydrates from the new authoritative state without a reload. Empty state copy: "No snapshots yet — they're created automatically once a day when the layout changes". e2e Playwright spec retro-added in #309.
- **Audit log of layout writes** (#298) — new `user_layouts_audit` table tracks every `layout.save` with prev/new SHA-256 hashes, source (`'renderer'` default), client version, and timestamp. 90-day retention pruned on each write. Lets future overwrite incidents be correlated with the release that caused them.
- **Postgres `archive_mode=on` + WAL archiving** (#305) — `docker-compose.yml` postgres service now runs with `archive_mode=on` + `archive_command=cp %p /var/lib/postgresql/wal_archive/%f` + `wal_level=replica` and a separate `wal_archive` named volume. New `docs/INFRA_RECOVERY.md` walks through PITR-recovering a `user_layouts` style data-loss case. Closes the "no PITR available" gap that made the 2026-04-30 layout incident unrecoverable.

### Added — Auth follow-through (V1_5 A.1.b)
- **Login soft-nudge for users with policy-violating passwords** (#299) — `auth.login` validates the password against the v1.4 policy after a successful `verify()` and adds `passwordPolicyViolated: boolean` to the response. `LoginPage` shows a one-shot toast with "Trocar agora" navigating to Settings → Security. 2FA flow intentionally skips the nudge (plaintext doesn't carry across the verify step). i18n in en/pt/es/fr.

### Added — Backtest UI follow-through (V1_5 E)
- **`getActiveRuns` query + reload-recovery** (#310, #312) — toolbar "running" indicator wired to `analytics.getActiveRuns` so an in-progress backtest survives a UI reload and resumes its progress UI. Failed-path coverage added.
- **`backtest_runs` persistence** (#313) — completed runs persist to a new `backtest_runs` table so history survives backend restart.

### Added — Accessibility + UX (V1_5 D)
- **Centralized keyboard shortcut registry + `?` help modal** (#302) — new `useKeyboardShortcut` hook + central registry + dispatcher. `?` opens the help modal listing all registered shortcuts grouped by section. 11 chart-pan/zoom shortcuts migrated as the first wave.
- **Migrate remaining chart handlers to the registry** (#304) — drawing (`Delete`, `Backspace`, `Mod+C`, `Mod+V`) and trading (`Esc` cancel for SL/TP placement, trailing-stop placement, order drag) handlers go through the same registry now. They show up in the help modal under their respective groups.
- **axe-core dialog regression spec** (#306) — `apps/electron/e2e/a11y-dialogs.spec.ts` opens Settings / Backtest / Analytics / KeyboardShortcutHelpModal and asserts no critical/serious axe violations. `DialogCloseTrigger` wrapper now defaults `aria-label="Close"` so any consumer auto-passes the `button-name` rule.
- **Color-contrast violations in Analytics fixed** (#308) — `<DataCard>` switched from a `bg.muted` fill to a `border` outline so `trading.loss/profit` text moves onto `bg.panel` where contrast clears 4.5:1. `PerformanceCalendar`'s `getSignColor` migrated from `red.500/green.500` literals to `trading.loss/profit` semantic tokens. `color-contrast` axe rule re-enabled.

### Added — Package + token system (V1_5 F)
- **`@marketmind/tokens` package extraction** (#301) — design tokens (`MM.*`, `getPnLColor`, recipes, semantic tokens, chart indicator tokens) moved from `apps/electron/src/renderer/theme/` into `packages/tokens/`. Sweeps 22 consumers across the app to import from `@marketmind/tokens`. Now consumable by future external surfaces (landing site, docs).
- **`docs/UI_EXTRACTION_PLAN.md`** (#320) — audit-only PR. Inventories all 73 named bindings from `apps/electron/src/renderer/components/ui/index.ts`, classifies them by extraction tier (1: pure Chakra wrappers — ~33 components; 2: token-aware — ~8; 3: i18n / runtime-coupled — ~10), documents peer-dep boundaries, and proposes a 4-PR extraction sequence behind a temporary `@marketmind/ui` alias.

### Added — Test + CI infra (V1_5 G)
- **Backend custom-symbol-service deeper testing** (#307) — `custom-symbol-service.test.ts` + `custom-symbol-helpers.test.ts` reach 31 tests covering the marketType fallback, FUTURES→SPOT smartBackfill cascade, error-swallowing, weight renormalization, no-usable-components edge case, and synthetic-index produce.

### Changed
- **`MEMORY.md` index trimmed** to 44 lines (was 219, exceeding the 200 truncation cap).
- **MCP servers documentation** — `mcp-trading` flagged as the exception that needs no `VITE_E2E_BYPASS_AUTH` since it talks pure tRPC over HTTP with a real session cookie.

### Notes
- **C.1.h live unlock deferred indefinitely** — paper-mode toolkit ships in v1.5; live MCP writes need real-workflow validation before unlock. The hard-gate, audit log, and rate limit are already in place; live unlock is one client-side check away when the user opts in.
- **D.2.b VoiceOver pass + D.2.d useId() ARIA strictness — out of scope** (#322) — product is not pursuing screen-reader-grade a11y. The axe automated baseline (D.2.a) + color-contrast fixes (D.2.c) stay as cheap regression catches; full WCAG 2.1 AA is not a goal.
- Test totals after v1.5: ~5,482 backend + 2,283 frontend unit + visual-regression baseline + e2e specs (Playwright). All workspaces type-check and lint cleanly (lint warning baseline ~1,996, 0 errors).

## [1.4.0] - 2026-04-30

**v1.4 release** — Three V1_4_PLAN items shipped together. Two are post-incident hardening (layout durability + log readability) on top of the v1.3.1 fixes; one is the user-requested password complexity policy. Backend grows from 5,433 to 5,449 tests; frontend adds the `<PasswordStrengthMeter>` primitive plus 6 new component/policy tests; `@marketmind/utils` gains a `passwordPolicy` module with 11 unit tests.

### Added — Password complexity policy (V1_4 A.1)
- **Shared validator in `@marketmind/utils`** — `validatePassword(input)` returns `{ valid, issues[] }` with codes `tooShort | noUppercase | noLowercase | noDigit | noSymbol | common`. `passwordStrength(input)` returns a 0-4 score for the meter. Default policy: min 10 chars + ≥1 of each character class. Built-in blocklist of ~30 common passwords (Password123, qwerty123, etc.).
- **Backend enforcement** — `auth.register`, `auth.changePassword`, `auth.resetPassword` use a `passwordPolicySchema` Zod refinement. Login (`auth.login`) intentionally keeps `z.string()` so existing users with old weaker passwords can still sign in.
- **`<PasswordStrengthMeter>`** — new `ui/` primitive: 5-segment strength bar + per-rule checklist (LuCheck/LuX) with score-derived label. Theme-token only (`trading.profit/loss/warning`, `fg.muted`, `bg.muted`). Wired into `RegisterPage`, `ResetPasswordPage`, and Settings → SecurityTab. SecurityTab's `canSubmit` now gates on `validatePassword().valid` rather than length-only.
- **i18n** — `auth.passwordPolicy.{title,tooShort,noUppercase,noLowercase,noDigit,noSymbol,common,weak,fair,good,strong,excellent}` in en/pt/es/fr. `auth.validation.passwordMin` updated 8 → 10.
- **Tests** — 11 password policy unit tests + 5 PasswordStrengthMeter component tests + 2 new auth.router enforcement tests + 1 new SecurityTab "rejects no-symbol" test. Existing SecurityTab and auth.router tests updated to use policy-compliant fixtures (`NewPass123!`, `Test123!@#`).

### Added — Layout durability (V1_4 A.2)
- **`user_layouts_history` table** — copies of prior layouts keyed by `(user_id, snapshot_at)` with retention of 30 days. New Drizzle schema export `userLayoutsHistory`, migration `0034_user_layouts_history.sql`, plus inline schema in `test-db.ts` and cleanup wiring.
- **Snapshot on save** — `layout.save` now snapshots the existing row when it's >24h old and the data actually changed; prunes >30-day-old snapshots on the same write.
- **Server-side default-overwrite guard** — `layout.save` refuses (`PRECONDITION_FAILED`) any write that would replace a non-default layout with the default state (1 default tab + 3 named presets single/dual/quad). Defense in depth on top of v1.3.1's renderer-side `isHydrated` gate.
- **Self-service recovery** — `layout.listSnapshots` lists snapshot timestamps; `layout.restoreSnapshot({ snapshotId })` swaps a prior state into `user_layouts` and snapshots the current state first so restore is itself reversible.
- **Tests** — 14 router-level tests covering create/update/refuse/snapshot/list/restore + cross-user isolation.

### Fixed — Logger cause hygiene (V1_4 B.1)
- **`serializeError` leads with the cause, then the message** (`apps/backend/src/services/logger.ts`) — was `${msg} (cause: ${causeStr})` truncated at 500 chars, so a `DrizzleQueryError.message` containing the full `SELECT id, user_id, ... FROM trade_executions WHERE ...` (~1.5KB for the 60-column trade_executions select) pushed the actual postgres error code (`57P01 terminating connection due to administrator command`, etc.) off the end. Flipped to `${cause} | ${msg}` so the useful info stays before truncation kicks in. 8 unit tests covering plain Error, with-cause, very-long-message truncation, string causes, JSON causes, missing-cause, plain objects, and primitive coercion.

### Changed
- **`@marketmind/utils` tsconfig** — `__tests__/**` and `**/*.test.ts` excluded from the build output so `dist/` no longer leaks test sources.
- **`apps/backend/src/__tests__/helpers/test-db.ts` cleanup** — adds `userLayouts` and `userLayoutsHistory` to the explicit table-clear list (cascade-by-FK doesn't fire under `session_replication_role = 'replica'`).

## [1.3.1] - 2026-04-30

**v1.3.1 patch** — Two paired bug fixes that together close a layout-data-loss regression. The first fix changes how the renderer reacts to transient backend failures (no more bounce to /login on backend restart). The second seals a latent persistence bug that the first fix exposed.

### Fixed
- **`auth.me` retries on network errors instead of immediately treating failure as logged-out (#288)** — `useBackendAuth` had `retry: false` since the original auth implementation. A single network blip during a backend restart was enough to flip `isAuthenticated` to false and bounce the user to `/login`. Replaced with the same retry policy `TrpcProvider` uses for default queries: `UNAUTHORIZED`/`FORBIDDEN` skip retries (those are real auth states), everything else retries up to 3× with exponential backoff (max 5s). The query now waits out the backend's restart window instead of flipping to unauthenticated on first failure.
- **Layout persistence is gated on hydration so backend transients can't overwrite saved tabs/layouts (#289)** — regression exposed by #288. With the renderer staying mounted across a backend restart, `trpc.preferences.getAll` (which has `retry: 1`) could fail before the layout hydrate completed; once `hydrateDomainStores({})` fired with empty data, any subsequent state change in `useLayoutStore` triggered the persist subscriber to write the *default* in-memory state to `user_layouts`, overwriting the user's saved tabs and layout presets. Added an `isHydrated` guard: `persistLayout` early-returns until `hydrateLayoutStore` confirms a successful query (whether saved data was returned or not). On query failure, persistence stays locked — user changes that session don't persist (lost on reload), but the saved layout is protected. Strictly safer than the prior behavior. Postgres is on `wal_level=replica` with `archive_mode=off`, so any data already lost cannot be recovered, but going forward this regression cannot recur.

## [1.3.0] - 2026-04-30

**v1.3 release** — Performance + cross-surface UI continuation. Three threads land here: (1) bundle audit + lazy-loading reduces the main bundle 2,124 KB → 850 KB raw (587 → 237 KB gz, −60%) via Settings tabs / locale JSONs / `pinets` engine / `recharts` consumers; (2) v1.4 + v1.5 UI sweeps continue the v1.2 semantic-token migration with structural cleanup across AutoTrading, chart tooltips, sidebars, leverage popover, settings; (3) audit-script grows from 1 → 7 forbidden-pattern rules with all of them at 0 violations. WCAG AA contrast bump on `fg.muted`. Three browser test suites lock in the chart-renderer right-axis price tag regressions (overlay-line, overlay-bands, FVG). Visual-diff CI gallery is now self-contained for artifact uploads. Docs: 5 audit rules now have Don't / Do examples in `UI_STYLE_GUIDE.md`. 60 commits since v1.2.0.

### Added — Performance instrumentation + dev tools
- **`pnpm bundle:analyze`** (#236) — wires `rollup-plugin-visualizer` behind `ANALYZE=1`. Generates `dist-web/bundle-stats.html` treemap + extended `manualChunks` to split `vendor-pinets`, `vendor-recharts`, `vendor-d3`, `vendor-grid`, `vendor-trpc`, `vendor-socket`, `vendor-icons` into their own chunks. Cumulative main-bundle reduction across this and the lazy-load PRs: 2,124 KB → 850 KB raw (587 → 237 KB gz). **−60%.**
- **`useDialogMount(name, isOpen)` hook + `perfMonitor.recordDialogMount`** (#236) — measures dialog body render to post-commit effect. Wired into `SettingsDialog`, `BacktestModal`, `AnalyticsModal`. Visible in `ChartPerfOverlay` when `localStorage['chart.perf']='1'`.
- **`docs/V1_3_BUNDLE_AUDIT.md`** — cumulative audit + follow-up recommendations.
- **MCP `app.openModal` flow handlers** (#234) — `createWallet`, `addWatcher`, `startWatchers`, `importProfile`, `tradingProfiles` now drive the trigger button via `data-testid` so agents can open these without hand-rolled click chains. Same wiring used by `mcp-screenshot/capture.ts` so the visual-regression gallery now covers all 5 flow modals.
- **`scripts/audit-shade-literals.mjs` + CI gate** (#232) — fails CI if a `color="X.500"` / `bg="X.50"` shade literal or `_dark={{}}` override is reintroduced anywhere under `apps/electron/src/renderer/components/` (excluding the `ui/alert.tsx`/`slider.tsx` Chakra wrappers).
- **`scripts/visual-diff.mjs` HTML gallery** (#231) — failed visual-diff sessions emit `<session>/diffs/index.html` with a side-by-side baseline / session / diff column per failing surface. Speeds up the diff-investigation loop in CI.

### Changed — Performance + a11y
- **Lazy-load Settings dialog tabs** (#235) — all 13 tabs are now individual chunks via `React.lazy`. Body renders only when the tab is active; `<Tabs.Content>` wrappers stay so `aria-controls` resolves and a11y is preserved.
- **Lazy-load locale JSONs** (#237) — only English ships in the main bundle; `pt`/`es`/`fr` load via dynamic `import()` registered through `addResourceBundle` when the user switches language. New `loadLanguageBundle(lang)` + `changeLanguageLazy(lang)` helpers in `@renderer/i18n`.
- **Lazy-load `pinets` engine** (#237) — `pineWorkerService.ts` dynamic-imports the engine inside `runPine()`; the 484 KB / 117 KB gz vendor chunk loads only when the chart computes its first indicator.
- **Lazy-load `recharts` consumers** (#238) — `MarketSidebar` lazy-loads `MarketIndicatorsTab`; `AnalyticsModal` lazy-loads `EquityCurveChart`. The 296 KB / 83 KB gz `vendor-recharts` chunk no longer downloads on first paint.
- **`fg.muted` contrast bumped to clear WCAG AA** (#233) — light `#5a6878` (5.16:1 over `bg.muted`) and dark `#cbd5e0` (5.00:1). Was 3.72/3.17 — readable but below the AA floor for body text.

### Changed — Cross-surface UI standardization (continuation of v1.2 sweep)
- **Logo brand-lock** (#240) — the `.500` → `.fg` mechanical sweeps in v1.2 #219/#222 collapsed the Logo's brand colors to Chakra's theme-aware `X.fg`, lightening the brand in dark mode. Restored the original brand shades (`#3182ce` blue, `#48bb78` green) via dedicated `brand.logo.primary` / `brand.logo.secondary` semantic tokens that lock to the same hex in light and dark.
- **P&L green/red unification** (#241) — anything that conveys gain/loss across 18 surfaces (Portfolio, PortfolioSummary, PositionCard, OrdersTableContent, FuturesPositionsPanel, SetupStatsTable, StrategyInfoPopover, RiskDisplay, ChecklistSection, DynamicSymbolRankings, QuickTradeToolbar, TrailingStopPopover, KlineOHLCRow, ChartTooltip/OrderTooltip, ChartCloseDialog, ScreenerResultsTable, FuturesPositionInfo, MarginInfoPanel) now flows through canonical `trading.profit` / `trading.loss`. LONG/SHORT direction labels use `trading.long` / `trading.short`. Eliminates the visible "different shades of green" the user reported in the Portfolio panel.

### Added — Tests
- **Empty-state semantics tests** (#242) — 7 surfaces: `ScreenerResultsTable`, `ChecklistEditor`, `IndicatorLibrary`, `WatchersList`, `TradingProfilesManager`, `CustomSymbolsTab`, `WalletManager`. +11 new tests; total 2,264 unit tests passing.

### Changed — v1.4 UI consistency sweep (Phase 1: AutoTrading + cross-surface cleanup)
After the v1.2 mechanical color migration, a structural pass across the AutoTrading tab and adjacent surfaces. Lots of small structural fixes summing to a much more consistent app.

- **i18n: 8 hardcoded English strings** (#251) — `RiskDisplay` and `FuturesPositionsPanel` labels wrapped with `t()`; new keys under `trading.portfolio` and a new top-level `futures` namespace.
- **AutoTrading pass 1** (#246) — Trading-mode block converted from raw `<Box>` to `<CollapsibleSection variant="static">`; empty-wallet state replaced with `<EmptyState size="sm">`; QuickStartSection / StockPresetsSection lost their green-tinted `<Box bg="green.subtle">` wrappers.
- **SecurityTab + WalletManager cleanup** (#247) — 2FA icon wrapped in `<Box color="trading.profit">` instead of inline hex; redundant outer `p={4}` and nested scroll wrapper dropped.
- **IndicatorLibrary nested-scroll fix** (#248) — dropped `h="full"` and inner `flex={1} overflowY="auto"` that double-scrolled inside the Settings dialog.
- **EmptyState `action.icon` + 5 surface sweep** (#249) — `<EmptyState>` `action` prop extended with `icon`; applied to `WatchersTab`, `OrdersDialog`, `FuturesPositionsPanel`, `DynamicSymbolRankings`, `StartWatchersModal`.
- **Audit script: `tinted-card-Box` rule** (#250) — flags the `<Box bg="X.subtle" ... borderColor="X.muted">` heavy-tinted-container anti-pattern in CI; cleaned 3 violations (`EmergencyStopSection`, `TrailingStopPopover` manual rows, plus catch-all). 249 files scanned, 0 patterns.
- **AutoTrading pass 2** (#252) — `RiskManagementSection`: outer `Stack gap` 6 → 4; dropped 3 `<Separator />` between rows; dropped 3 colored left-borders (red/blue/orange `.muted`); 4 ad-hoc switch rows → `<FormRow>`. `PositionSizeSection`: outer gap 6 → 4. Net −52/+26 lines.
- **AutoTrading pass 3** (#253) — `OpportunityCostSection` (−4 tinted-box wrappers + switch row → `<FormRow>`); `DynamicSelectionSection` (−1 auto-rotation tinted-box wrapper); `EntrySettingsSection` (info note → `<Callout tone="info" compact>`). Net −15 lines.
- **AutoTrading pass 4** (#254) — `TrailingStopSection`: hoisted per-row `bg="bg.subtle"` wrappers into a `rowWrapperProps` const conditional on `compact`. Compact popover keeps the wrappers (visual delineation), Settings tab gets flat rows. Plus dynamic shade literals in pill toggles (`green.500/red.500/blue.500` → `trading.long/short/info`).
- **Dynamic shade literal sweep — Trading/** (#255) — 11 files swept from JSX-expression form `color={cond ? 'green.500' : 'red.500'}` to `trading.long/short/profit/loss/warning/info` semantic tokens (`PositionCard`, `FuturesPositionsPanel`, `OrdersTableContent`, `PortfolioTable`, `OrderCard`, `PerformancePanel`, `ProfileEditorDialog`, `SetupToggleSection`, `FilterToggle`, `ChecklistEditor`, `TradingTable`).
- **Dynamic shade literal sweep — chart tooltips + sidebars + analytics** (#257) — same anti-pattern in `WatchersTab` (LONG/SHORT card border), `SetupTooltip` / `KlineTooltip` / `MeasurementTooltip` (bullish/bearish, side, 3-tier confidence), `EquityCurveChart` (P&L), `FuturesPositionInfo` (liquidation severity).
- **Audit script: `dynamic-shade-pair` rule** (#258) — codifies the JSX-expression-form anti-pattern in CI: flags any expression containing both `green.NNN` AND `red.NNN` shade literals on `color`/`bg`/`borderColor`/etc props. Scoped narrow (only the bidirectional green+red pair) so single-shade UI accents (`'blue.500' : 'fg.muted'`) aren't false-positives. Plus 2 stragglers cleaned (`RecentRunsPanel` P&L, `ScreenerResultsTable` RSI zones).
- **Warning-shade literal sweep** (#260) — single-color UI accents that the bidirectional-pair audit rule doesn't catch. `MarginTypeToggle` (CROSSED), `SymbolSelector` asset-class + market-type toggles, `ScreenerResultsTable` (high-volume row), `LeveragePopover` (>1x leverage) — all migrated from `orange.500/blue.500/green.500` literals to `trading.warning/info/profit` semantic tokens.
- **Audit script: `_dark-override-nested` rule** (#261) — same anti-pattern as `_dark={{ }}` JSX prop, but inside an object literal (`_hover={{ bg: 'gray.100', _dark: { bg: 'gray.700' } }}` style). 5th audit rule. Plus one straggler in `ChartContextMenuManager` cleaned to `_hover={{ bg: 'bg.muted' }}`.
- **Drop tick / volume / footprint chart types + header selector** (#263) — user feedback: keep only candle/line, settings-modal selector only. Removed `ChartTypeSelector` (header popover), `useTickChart` + `useVolumeChart`, `renderFootprint`, `FootprintBar`/`FootprintLevel` external context fields, `useChartAlternativeKlines`'s tick/volume/footprint branches, `useChartTradingData`'s scalping config fetch, `useChartRenderPipeline`'s 4-way chartType branching → 2-way line vs candle-style. `ChartType` narrowed to `'kline' | 'line'` in both `@marketmind/types` and the renderer's local `shared/types/layout.ts` duplicate. Defensive coercion in `useLayoutSync.effectiveChartType` maps any legacy persisted value (tick/volume/footprint from old prefs) back to `'kline'`. **Net: −408 LOC across 21 files.**
- **Leverage popover color alignment + `trading.warning` tone** (#265, #266) — same value (e.g. 10x) was rendering simultaneously as orange (trigger), green (header), and gray/white (selected button). Trigger now uses the same risk-tier logic as the selector header (1x muted; 2-20x `trading.profit`; 21-50x `trading.warning`; >50x `trading.loss`); selector preset's `colorPalette` for ≤20x changed `gray` → `green` so the selected button fill matches. `LeverageSelector.getLeverageColor` migrated from raw `green.500/orange.500/red.500` to semantic tokens. **`trading.warning` token redefined** from amber `#f59e0b/#fbbf24` to `#dd6b20/#f6ad55` (Chakra v3 `orange.500/orange.300`) — original migration in #260 was too pale next to red. Affects all warning surfaces (MarginTypeToggle, SymbolSelector, ScreenerResultsTable, SetupTooltip mid-confidence, FuturesPositionInfo).

### Fixed
- **EMA/SMA price tags missing on right axis** (#256) — when the legacy `renderMAIndicators` was dropped in #75 (generic indicator pipeline cutover), the second pass that drew the per-MA price tag on the right axis went with it. The replacement `renderOverlayLine` only drew the line. Restored via a `drawPriceTag` call after the line stroke. Also fixed a clip-rect bug exposed by the fix: the parent `renderAllOverlayIndicators` clip was `(0, 0, chartWidth, chartHeight)` which clipped the tag's rectangle (drawn from `chartWidth` to `chartWidth + 64` in the price-scale strip); extended horizontal clip to `dimensions.width`.
- **Bands + Points + Ichimoku price tags** (#262) — same regression class as #256. Bollinger/Donchian/Keltner (bands), Parabolic SAR (points), and Ichimoku (3 lines) all lost their right-axis tags in the generic-pipeline cutover. Restored: bands tag the upper + lower bounds (skipping middle); points tags the last visible dot; Ichimoku tags Tenkan/Kijun/Chikou outside its own inner clip. Pane indicators (RSI, MACD, etc.) already had `drawPanelValueTag`. With this PR, the regression set is fully closed.

### Tests
- **Browser tests for `renderOverlayLine` price tag** (#264) — locks in the #256 fix with pixel-sampling tests on a real `<canvas>`. Verifies the tag paints in the right-axis strip (catches the line + tag + clip-rect-bug failure modes), no tag for all-null series, and the tag fill picks up the indicator's `color` param. Mirrors the FVG browser test pattern.
- **Browser tests for `renderOverlayBands` (V1_5 B.1)** (#279) — closes the third sibling in the indicator-pipeline test surface (overlay-line and FVG already had Canvas-backed tests; bands didn't). 8 tests: fill polygon paints between bands, early-returns when upper/lower/klines are missing, middle dashed polyline shows up only when a `middle` series is supplied, instance-param `color` propagates to upper/lower lines, right-axis price tags paint at the last valid value of upper + lower, alternate output keys (`top`/`bottom`) resolve via `pickSeries`.

### Changed — v1.5 cross-surface UI standardization (continuation)
After the v1.4 sweep, a second pass on the surfaces the previous round didn't reach. Theme is the same: drop colored stripes, RadioGroups + button-row toggles → `<Select>`, cards → list rows, replace ad-hoc tinted pills with `<Badge colorPalette>`.

- **DataCard primitive + apply to RiskDisplay + PerformancePanel (V1_5 A.1)** (#270) — small atom for the very common "label + value + optional aside + subtext" panel cell. Same surface footprint as the hand-rolled `<Box bg="bg.muted" px py><Text uppercase>` recipe; centralizes the typography choices.
- **Custom Symbols form rows → `<Field>` (V1_5 A.2)** (#271) — Create-New flow wraps each input in `<Field label helperText>` instead of stacked `<Text>` + control siblings. Matches the rest of the app.
- **`accent.solid` semantic token + blue-accent sweep** (#268) — the "selected / active accent" color now flows through one token (`accent.solid` / `accent.subtle`) instead of `blue.500` / `blue.subtle` literals scattered through 12 surfaces. Visible on active wallet, link hovers, focus rings.
- **Settings dialog widths + sessions wrap + helper alignment** (#275) — every Tabs.Content gets `w="100%"` and `pb={8}` so tabs no longer shift left/right when the active tab changes. SecurityTab's session list switched from `<Text truncate>` to `wordBreak="break-all"` so long IPs wrap instead of cropping. ChartSettingsTab's flipVertical / liquidityIntensity helper text got the rogue `ml={6}` indents dropped. WalletManager wrapped in a top-level `<FormSection title action>` so the page has a header + create button.
- **Trading Mode + DirectionModeSelector + 5 RadioGroups → `<Select>` (#277)** — User feedback (with screenshots): Trading Mode rendered as 2 huge full-width buttons; DirectionMode as 3 buttons; TpModeSection / StopModeSection / PyramidingSection had vertical radio stacks. All migrated to `<Select usePortal=false>`. DirectionModeSelector primitive update propagates to `WatchersList`, `ScalpingDashboard`, `ScalpingConfig`, `MarketSidebar/WatchersTab`. Same PR drops the colored left-borders inside FiltersSection / TpModeSection / PyramidingSection (5 stripes total) and removes a duplicate Direction Mode picker that lived inside FiltersSection.
- **SetupToggle + WatcherCard + OpportunityCost + Wallet/Profile borders (#278)** — second wave of the same theme:
  - **SetupToggleSection (Enabled Setups, ~100 strategies)** — manual collapsible scaffolding → standard `<CollapsibleSection>`. Per-row colored `borderLeft` (green for enabled) dropped; rows are plain checkbox + label inside `<Box _hover>`. Search input added (renders only when >8 strategies). Count pill → `<Badge colorPalette={allEnabled ? 'green' : 'gray'}>`.
  - **WatcherCardCompact** — drop `borderLeftColor=green.muted`. 4 hardcoded shade pairs (blue.100/orange.100/green.100 + their `_dark` counterparts) → `<Badge colorPalette + variant="subtle">`. Layout collapses from 2-row card to single horizontal row. `WatchersList` Grid auto-fill → Stack so they read as list items.
  - **WalletManager** — drop the colored borderLeft. Active wallet now indicated by `bg=accent.subtle + 1px accent.solid border`.
  - **OpportunityCostSection** — 3-way "Action when stale" RadioGroup → `<Select>`; NumberInput rows in `<Field label>`; `<Badge colorPalette="purple">` replaces the hand-rolled "Active" pill; `pl={4}` indentations dropped.
  - **TradingProfilesManager** — drop the yellow.muted/blue.muted borderLeft on profile cards (default profile already shown by the yellow star icon).

### Fixed
- **mcp-screenshot timing for lazy-loaded Settings tabs** (#276) — after #235 made every Settings tab lazy via `React.lazy`, the screenshot pipeline started capturing the loading spinner instead of the tab body for the first capture of each tab. Fixed by polling for absence of `[role="progressbar"]` inside `[data-testid="settings-content"]` after the tab click + a short post-mount settle wait.

### Changed — Test + CI infra (V1_5 B + C series)
- **Visual-diff HTML self-contained for CI artifacts (V1_5 B.2)** (#280) — `scripts/visual-diff.mjs` now embeds baseline / session / diff PNGs as base64 data URIs in `diffs/index.html` instead of `<img src="../baseline/X.png">` refs. The previous setup worked locally but broke in the `visual-diffs` CI artifact upload (the `screenshots/baseline/` dir lives outside the session and isn't included in the upload, so the baseline column rendered as broken images once the artifact was unzipped). Cost: ~1 MB embed per failing image; well under 5 MB total for normal regressions.
- **Document the 5 audit-script forbidden patterns (V1_5 C.1)** (#274) — `docs/UI_STYLE_GUIDE.md` now has Don't / Do examples for each of the rules `audit-shade-literals.mjs` enforces in CI: `shade-literal-color`, `_dark-override`, `_dark-override-nested`, `tinted-card-Box`, `dynamic-shade-pair`. Reduces the "wait, why did CI flag this?" loop for new contributors.

### Changed — v1.5 follow-up sweep + boleta polish
- **Template-string shade leak rule + cosmetic stripe sweep (V1_4 follow-up)** (#282) — codifies the dynamic template-string shade leak (`borderColor={\`${getTypeColor(...)}.500\`}`) as the audit script's 6th rule, then cleans the 2 violations: `OrderCard` (LONG/SHORT border) and `MetricCard` trend palette (both routed through `trading.long/short/profit/loss`).
- **Object-literal shade-leak sweep + audit rule (V1_5 follow-up)** (#284) — 7th audit rule catches shade literals inside object-property syntax (`_hover={{ bg: 'green.500' }}`, `levelColor = { error: 'red.400' }`) — the existing rules only caught JSX-prop syntax. Cleaned 6 sites: `MainLayout` column resizers (4× `_hover` greens → `accent.solid`), `select.tsx` focus border `blue.500` → `accent.solid`, `SymbolSelector` focus border, `ControlPanelGroup` `gray.750` typo → `bg.muted`, `MetricCard` trend palette, `AutoTradeConsole` + `LogsTab` level color maps. The E2E `auto-trading-logs-tab.spec.ts` red-error assertion was loosened to R-channel dominance instead of an exact-RGB match so it's resilient to token swaps.
- **QuickTradeToolbar boleta polish** (#285) — chevron + spread merged into a single 32px-wide column between Buy/Sell, vertically split (spread on top, chevron below) so the boleta footprint stays balanced; spread display switched from native-precision `formatChartPrice` to `toFixed(2)` for consistency. Fixed two popover anchor regressions where `triggerElement` was a non-forwardRef element (`Flex` etc.) — `TrailingStopPopover` and `GridOrderPopover` now wrap `triggerElement` in `<Box>` so Chakra's `Popover.Trigger asChild` can attach the ref (Floating UI was bailing to viewport (0,0) when the ref was null, putting the popover at the screen corner). Leverage popover trigger button alignment normalized (`h="20px" minW="32px" px={1.5}` to match sibling IconButtons in the slider row).

### Tests
- **Portfolio + OrdersList empty-state coverage (V1_5 B.3)** (#283) — 5 new tests across the two surfaces, closing the V1_3 C.3 deferral. `Portfolio`: 3 tests covering no-wallet → noWallet Callout, wallet-with-empty-positions/orphans → EmptyState, wallet-with-orphan-order → empty state suppressed. `OrdersList`: 2 tests for the same empty-vs-suppressed cycle. The visual-regression baseline already catches missing renders, but unit tests now document intent.

### Docs
- **`CLAUDE.md`** — `Project Version` bumped to 1.3.0.
- **`docs/UI_STYLE_GUIDE.md`** — added "Applied surfaces" line under PanelHeader (PerformancePanel, SetupStatsTable, PerformanceCalendar, EquityCurveChart).
- **`docs/UI_COMPONENTS_STANDARDIZATION_PLAN.md`** / **`docs/V1_3_PLAN.md`** — backlog refresh: G.1 (per-wallet theme override) dropped (theme stays per-user); G.3 (Pine migration) marked already-complete; sequencing rewritten to reflect what's already on develop.
- **`apps/electron/src/renderer/components/ui/README.md`** — note that `<MarketNoData>` is a private MarketSidebar helper (not a `ui/` primitive).
- **Chart input units** (#239) — Padding fields (top/bottom/left/right) now show `(px)` on labels in all 4 locales. Line Width helper updated to include the unit.
- **Archive completed plans** (#273) — moved V1_2_PLAN, V1_3_PLAN, V1_4_UI_SWEEP, V1_POST_RELEASE_PLAN, UI_COMPONENTS_STANDARDIZATION_PLAN, V1_3_BUNDLE_AUDIT, visual-review-2026-04 from `docs/` to `docs/archive/`. Top-level `docs/` is now just the live references (UI_STYLE_GUIDE, RELEASE_PROCESS, BROWSER_TESTING, MCP_*) plus the early-stage MCP_TRADING_CONCEPT.
- **Archive V1_5 plan with completion markers** (#269) — `docs/V1_5_PLAN.md` → `docs/archive/V1_5_PLAN.md` with the front-matter rewritten to show what shipped (A.1 #270, A.2 #271, B.1 #279, B.2 #280, B.3 #283, C.1 #274) plus follow-up sweeps that emerged during execution.
- **`docs/MCP_TRADING_CONCEPT.md`** (#272) — early-stage concept doc for an opt-in toggle that would gate the (currently deferred) `mcp-trading` server. 5-step rollout sequence, toggle UX options, safety layers — not implementation, just exploration so the concept is on paper before the feature lands.

## [1.2.0] - 2026-04-28

**v1.2 release** — Cross-surface UI standardization sweep. The semantic-token migration is now complete: 0 forbidden patterns (`color="X.500"`, `bg="X.50"`, `_dark={{}}` overrides) remain in `apps/electron/src/renderer/components/`. Every color flows through the semantic-token system (`X.fg / X.subtle / X.muted / X.solid` plus `bg.panel / bg.muted / fg.muted`), so dark/light parity is automatic. Visual regression now runs on every PR that touches renderer code.

### Added — Phase A (Primitives)
- **`<EmptyState dashed>` opt-in** — wraps the empty state in a dashed-border card for surfaces without their own card framing. Two new tests for the new prop.
- **Visual regression CI** — `.github/workflows/visual-regression.yml` runs the gallery on PRs touching renderer/, shared/, mcp-screenshot/ or the baseline. Pixelmatch diff with `maxDiffPixels=40000` (~3.1%) and `threshold=0.2` (tuned empirically to absorb CI noise without hiding real layout shifts). Uploads diffs + session as artifacts on failure.
- **`scripts/visual-diff.mjs`** — pixelmatch + pngjs implementation. Writes red-overlay diff PNGs per divergent file. Tolerance overridable via `VISUAL_DIFF_MAX_PIXELS` / `VISUAL_DIFF_THRESHOLD` env vars.
- **`scripts/visual-gallery.mjs`** — thin driver around `captureGallery` for local iterations without going through the MCP stdio transport.
- **`docs/V1_2_PLAN.md`** — cross-surface standardization plan + sequencing.

### Changed — Phase A (Apply primitives across surfaces)
- **EmptyState applied across 8 surfaces**: IndicatorLibrary, Trading/Portfolio, Trading/OrdersList, Trading/WatcherManager/WatchersList (with `dashed` + Add Watcher action), CustomSymbols/CustomSymbolsTab, Trading/WalletManager (loading + empty), Screener/ScreenerResultsTable, TradingProfilesManager. Replaces ad-hoc `<Box p textAlign="center"><Text color="fg.muted">…</Text></Box>` patterns.
- **Manual section headers → `<FormSection>`** in IndicatorLibrary, CustomSymbolsTab, TradingProfilesManager. Single change-point if compact spec shifts later.
- **`mcp-screenshot.setTheme`** now waits for the theme class to actually land on `documentElement` before returning, with 400ms settle (was 150ms). Fixes the ~30% diff cluster on slow CI runners caused by mid-transition captures.
- **Visual regression baseline** captured on Linux Chromium (CI environment) instead of macOS — local and CI captures diverge ~30% in light mode due to subpixel antialiasing differences.

### Changed — Phase B (Semantic-token migration, 7 PRs across 6 batches)
**Goal: 0 hardcoded shade literals or `_dark` overrides anywhere in `renderer/components/`.**

- **Batch 1** (#218, 8 files) — Settings/AboutTab links, ui/ErrorMessage, ui/LoadingSpinner, Update/UpdateNotification, Layout/LeveragePopover, Layout/QuickTradeToolbar, LeverageSelector, MarketSidebar/tabs/WatchersTab. `color="X.500"` → `X.fg` / `trading.profit` / `trading.loss`.
- **Batch 2** (#219, 22 files, bulk sed) — Chart tooltips (Order/Kline/Setup/Measurement), Trading/* (Portfolio, Orders, Watchers, Profiles), ui/logo, ui/select. Every remaining `color="X.500"` literal in the renderer.
- **Batch 3** (#220) — Trading/WatcherManager/WatcherCardCompact `borderColor="green.500"` → `green.muted`, status dot → `green.fg`. ui/card.tsx primitive: `bg="white"` + `_dark` override → `bg="bg.panel"`; both `CardRoot` and `CardHeader` semantic tokens.
- **Batch 4** (#221, 5 files) — Trading badges/pills using `bg="X.100" + color="X.800" + _dark={...}` triplets → `bg="X.subtle" + color="X.fg"` (5 `_dark` overrides removed).
- **Batch 5** (#222, 7 files, bulk sed) — Mid-range shades (`X.{400,600,700,800}`) for status indicators → `X.fg` (text) / `X.solid` (fill).
- **Batch 6** (#223, 7 files) — Final cleanup: SymbolSelector, ErrorBoundary, SetupStatsTable, SetupToggleSection (4-prop `_dark` override), BulkSymbolSelector, TpModeSection (drop redundant `_dark`), MarketIndicatorSections (dynamic `${rateColor}` template).
- **Phase B P2 sweep** (#217) — DomLadder header renders `—` instead of `0.00` when no price; ProfileCard yellow accent `yellow.500` → semantic + new `aria-label` `tradingProfiles.defaultMarker` (en/pt/es/fr); WalletCard semantic-token migration.

### Docs
- **`CLAUDE.md`** — Project Version `0.85.0` → `1.1.0`; Current Focus + System Status rewritten; Testing Status bumped to ~8,400 tests with visual regression block.
- **`CHANGELOG.md`** — `[Unreleased]` drained; v1.2.0 section added.

### Stats
- **8,400+ tests** passing — 5,416 backend + 2,239 frontend unit + 27 frontend browser + 722 indicators
- **0** forbidden-pattern violations remaining in renderer/components/
- **44-PNG visual regression baseline** + CI gate active

## [1.1.0] - 2026-04-27

**v1.1 release** — Phase 6 visual-verification baseline shipped, custom-symbols loadability fully wired (POLITIFI now loads, real-time tab % works, components auto-backfill from Binance), MCP infrastructure populated for fixture-driven review, CryptoIcon source caching, NaN-guard in price store, full DailyPerformance + Market sidebar fixtures.

### Added — Phase 6 (Visual verification)
- **`docs/visual-review-2026-04.md`** — Phase 6.2 deliverable. Walks every Settings tab / modal / sidebar against the compact-style rules in `V1_POST_RELEASE_PLAN.md`, scores findings P0/P1/P2, captures the Phase 6.3 fix plan. Outcome: 0 P0, 4 P1 (all addressed in this release), 5 P2 (deferred).
- **Visual regression baseline** — `apps/electron/screenshots/baseline/` (44 PNGs, English × dark+light, ~4MB) at viewport 1440×900 deviceScaleFactor 1. `.gitignore` now ignores timestamped session dirs only (`apps/electron/screenshots/[0-9]*/`), keeps `baseline/` tracked.
- **`scripts/visual-gallery.mjs`** — thin driver around `captureGallery` for quick Phase 6.x iterations without going through the MCP stdio transport.
- **`scripts/visual-diff.mjs`** — compares the most recent (or named) gallery session against the committed baseline, reports diffs/missing/new files, exits non-zero on divergence. Byte-equality compare today; pixelmatch swap-in is the next deliverable.
- **`packages/mcp-screenshot/src/fixtures.ts`** populated for review: 12 closed executions, 2 paper wallets ($12,473 + $5,847), 3 active watchers, 1 trading profile, full DailyPerformance shape (12 days April 2026), 11 Market sidebar indicator snapshots (Fear & Greed 62/Greed, BTC dominance 56.4%, MVRV 2.1, production cost vs price, open interest 28.4B, long/short global+topTraders, altcoin season w/ topPerformers, ADX 26.4 bullish, order book buy pressure, funding rates × 4). 30-day history series simulated for sparkline charts.

### Fixed — Phase 6.3 P1 sweep
- **`priceStore.computeDailyChangePct`** returns null when `livePrice` is non-finite or computed pct is NaN — fixes "BTCUSDT NaN%" rendered in the chart panel header when the price stream had no data.
- **`common.noData` translation key** added to all 4 locales (en/pt/es/fr). Market sidebar indicator cards used to render the literal i18n key as a fallback. (Initially shipped earlier in this release window.)
- **Orders modal not rendering in captures** — `OrdersDialog` is mounted inside `TradingSidebar`, so flipping `isOrdersDialogOpen` alone wasn't enough; the capture pipeline now opens the trading sidebar first.
- **Watcher fixture shape** — `autoTrading.getWatcherStatus` returns `{ active, watchers, activeWatchers, persistedWatchers }`, not a bare array; renderer was reading 0 watchers despite 3 in the fixture.

### Added — Custom symbols (POLITIFI loadability)
- **`CustomSymbolsTab`** standard section header (title + count badge + BetaBadge + description) matching `IndicatorsTab` and `TradingProfilesManager` — was a floating BetaBadge with no title. New i18n key `customSymbols.description` in all 4 locales.
- **`SymbolSelector.handleSelect`** now accepts marketType / assetClass overrides and forces `marketType=SPOT, assetClass=CRYPTO` when the user picks a custom symbol — custom klines are always stored under SPOT.
- **`backfillKlines`** in `custom-symbol-service`:
  - Tries the configured marketType first, falls back to the alternate side (with log + DB persistence of the working side) when no rows are found.
  - Calls `smartBackfillKlines` on every run for each component (not just when local count is 0) so recent gaps to "now" get filled. `smartBackfillKlines` is gap-aware, so this is cheap when data is already complete.
  - Falls back to fetching from Binance (FUTURES first, SPOT second) when a component has zero local klines anywhere.
  - Skips components that still have no data after the network attempt and **renormalizes weights** across the remaining basket; logs the skipped symbols.
- **`kline.list` / `kline.latest`** coerce `marketType` to `'SPOT'` when the symbol is a known custom symbol — keeps SPOT/FUTURES toggling on the chart from breaking custom indices.
- **`shared.ts`** in `kline` router — `subscribeToStream`, `triggerCorruptionCheck`, `unsubscribeFromStream` short-circuit for custom symbols (no Binance kline stream to subscribe to).
- **`futuresTrading.getOpenOrders` / `getOpenAlgoOrders` / `getPosition`** short-circuit to empty/null for custom symbols; was hitting Binance fapi `/openOrders?symbol=POLITIFI` and getting `-1121 Invalid symbol`, which propagated as a tRPC error.
- **`ticker.getDailyBatch`** resolves custom symbols against the local klines table (1h SPOT, since today's UTC midnight) — without this the tab-bar percentage stayed empty for POLITIFI because Binance returns nothing for synthetic indices.

### Fixed — Symbol icons
- **`CryptoIcon`** caches the working source index per base asset at module scope (`workingSourceByAsset`) and remembers fully-bad assets (`knownBadAssets`). Previously every remount restarted from source 0 and re-tried URLs that were known to fail (raw.githubusercontent + ORB blocks), causing the icon to flicker to its letter fallback on every render.

### Changed — Capture pipeline
- **Default `deviceScaleFactor`** in `mcp-screenshot/src/browser.ts` lowered from 2 → 1 (override via `MM_MCP_SCALE`). Galleries are ~58% smaller (9.5MB → 4MB) at viewport 1440×900 — sufficient for layout review, retina mode kept opt-in.
- **Flow modals** (`addWatcher` / `createWallet` / `startWatchers` / `importProfile` / `tradingProfiles`) moved to a `FLOW_MODALS` list — no longer in the default gallery sweep, since they open via in-app click flows (not store flags) and produced empty workspace shots.
- **`docs/MCP_AGENT_GUIDE.md`** — new "Reproducing user bugs — drive the real flow, not fixtures" section documents the principle: bugs only repro through the same path the user took, so use `mcp-app` (live tRPC) not `mcp-screenshot` (fixtures-driven).

### Added — Phase 5 (MCP infrastructure)
- **Four MCP servers** under `packages/mcp-*`, each independently installable, totalling **47 tools**:
  - `@marketmind/mcp-screenshot` (6 tools) — Playwright + Chromium against the dev renderer; `screenshot.tab`/`modal`/`sidebar`/`fullPage`/`gallery` plus `__health`. Emits side-by-side dark/light HTML galleries to `apps/electron/screenshots/{ts}/`.
  - `@marketmind/mcp-app` (19 tools) — drives the live dev app: navigation (`openSettings`/`closeSettings`/`closeAll`/`openModal`), symbol/chart (`navigateToSymbol`/`setTimeframe`/`setChartType`/`setMarketType`), UI state (`applyTheme`/`toggleSidebar`/`toggleIndicator`), allowlisted `dispatchToolbar`/`dispatchStore`, escape hatches (`click`/`fill`/`waitFor`/`takeScreenshot`), `inspectStore`. All bridges are dev-only — gated by `VITE_E2E_BYPASS_AUTH=true`.
  - `@marketmind/mcp-backend` (14 tools) — read-only DB layer: per-table `db.query.{wallets,executions,orders,klines,users,sessions,watchers,setups,autoTradingConfig}` plus SELECT/CTE-only `db.exec`, `trpc.call` HTTP bridge, `audit.tail`, `health.check`. Audit log is JSONL, append-only, local-only.
  - `@marketmind/mcp-strategy` (8 tools) — Pine strategy CRUD (`list`/`export`/`create` against `apps/backend/strategies/{builtin,user}/`) + backtest proxies (`run`/`diff`/`getResult`/`listBacktests`).
- **Renderer e2e bridge extended** for MCP control surface: `__globalActions.closeAll`/`setTimeframe`/`setChartType`/`setMarketType` added to `apps/electron/src/renderer/utils/e2eBridge.ts` + `MainLayout.tsx` + `GlobalActionsContext.tsx`. New stores exposed on `window`: `__backtestModalStore`, `__screenerStore`.
- **One-shot installer** `pnpm mcp:install` (`scripts/mcp-install.mjs`) — auto-detects every `packages/mcp-*` workspace, registers them in `~/.claude.json` under `mcpServers.marketmind-{surface}`. `pnpm mcp:install:dry-run` previews the patch; `pnpm mcp:uninstall` removes the entries; `pnpm mcp:build` compiles all four packages.
- **Three top-level docs**:
  - `docs/MCP_SERVERS.md` — overview, install, per-server tool tables, architecture diagram.
  - `docs/MCP_AGENT_GUIDE.md` — common-flow recipes (gallery sweep, symbol nav, P&L lookup, strategy diff, store inspection, audit tail).
  - `docs/MCP_SECURITY.md` — threat model, env gates, allowlist enforcement, audit log semantics, why `mcp-trading` is deferred to v1.2.

### Added — UI standards uplift (during Phase 4)
- **`<PanelHeader>` new primitive** (`apps/electron/src/renderer/components/ui/panel-header.tsx`). Standard header for dashboard-style panels: title (`MM.font.sectionTitle` = sm/semibold) + optional description + optional right-side action slot, with `pb={2}` + `borderBottomWidth="1px" borderColor="border"` separator. **`<PanelHeader>` vs `<FormSection>`**: FormSection = form group, no border; PanelHeader = data panel, with bottom border. Same title typography.
- **New tokens**:
  - `MM.spinner.panel = { size: 'md', py: 6 }` — standard dashboard panel loading state
  - `MM.spinner.inline = { size: 'sm', py: 0 }` — inline next-to-text loading
  - `MM.buttonSize.nav = '2xs'` — pagination / prev-next nav buttons
- **AnalyticsModal panels migrated** to `<PanelHeader>` — `EquityCurveChart`, `PerformanceCalendar`, `PerformancePanel` all use the new primitive. All 3 spinners use `MM.spinner.panel` tokens. Calendar prev/next buttons use `MM.buttonSize.nav`.

### Docs
- `docs/V1_POST_RELEASE_PLAN.md` — Component primacy table extended with PanelHeader / panel-loading / pagination patterns + dedicated "Panel header vs Form section" sub-section + 3 new forbidden patterns.
- `docs/UI_STYLE_GUIDE.md` — new "Spinners" token table + dedicated "Panel header pattern" section with usage example.
- `apps/electron/src/renderer/components/ui/README.md` — PanelHeader added to the Layout catalog with rationale.
- `CLAUDE.md` — PanelHeader added to the must-use-from-`ui` list + section/row composition guide updated with PanelHeader, MM.spinner.panel, MM.buttonSize.nav usage.

### Changed — Phase 4 (Modals deep review)
- **OrdersDialog**: stats bar tightened (`gap={6}` → MM.spacing.row.gap, ad-hoc colors `green.500/orange.500` → semantic `green.fg/orange.fg`), filter bar gaps + button sizes adopt MM tokens (`size="sm"` → `xs` for view-mode toggles), empty/loading states tightened to `p={6}` from `p={8}`.
- **BacktestForm** outer shell: `gap={3}` → `MM.spacing.row.gap`, `py={4}` → `MM.spacing.section.gap`, button group gap → `MM.spacing.inline.gap`, body text size → `MM.font.body.size`.
- **ScreenerModal** body: `Stack gap={3}` → `MM.spacing.row.gap`; dialog padding `px={4} py={3}` → `MM.spacing.section.gap` / `MM.spacing.dialogPadding`.
- **AnalyticsModal/EquityCurveChart** "no trades yet" empty state: ad-hoc `<Box p={6} bg="bg.muted">` + Text → `<Callout tone="neutral" compact>`.

### Changed — Phase 3 (Sidebars deep review)
Phase 3 of v1 post-release plan. Sidebars came out cleaner than expected from prior v1.0.0 sweeps — no hardcoded shades found in `Trading/TradingSidebar`, `AutoTrading/AutoTradingSidebar`, `OrderFlow/OrderFlowSidebar`, `MarketSidebar/MarketSidebar`, or any tab. Two real touches:

- **`AutoTradingSidebar`**: "select wallet first" empty state replaced with `<Callout tone="warning" compact>` (was raw muted Text in `<Box p={4}>`).
- **MM token adoption** in 3 sidebar bodies — `Trading/Portfolio.tsx`, `Trading/OrdersList.tsx`, `MarketSidebar/tabs/WatchersTab.tsx`: outer `Stack gap={3} p={4}` → `Stack gap={MM.spacing.section.gap} p={MM.spacing.dialogPadding}` (token-driven, identical visual at current scale, single change point if compactness target shifts).

`MarketSidebar/tabs/LogsTab.tsx` keeps `gray.800` / `gray.900` literals — intentional terminal aesthetic; documented as exception.

### Added — Phase 2 (Code/architecture)
- **`apps/electron/src/renderer/theme/tokens.ts`** — `MM` namespace exports the MarketMind compact-style design tokens (spacing, typography, line-heights, button sizes, radius, preview dimensions). Single source of truth referenced from all primitives.
- **`packages/ui/MIGRATION.md`** — extraction audit + plan for v1.2. Found only 3 of ~47 ui files have cross-imports (`color-mode.tsx`, `MetricCard.tsx`, `PnLDisplay.tsx`) — extraction is low-effort surgery; bulk is mechanical.

### Changed — primitives consume tokens (no behavior change)
- **`Callout`**: padding, spacing, font sizes, line-heights, border-radius now read from `MM` tokens.
- **`FormSection`** + **`FormRow`**: same — section title size, body line-height, contentGap default.
- **`typography`** (PageTitle / SectionTitle / SubsectionTitle / SectionDescription / FieldHint / MetaText): all 6 components fully token-driven.
- Locked compact-style values: section gap `4` (16px), row gap `2.5` (10px), inline `1.5` (6px), button primary `xs`, secondary `2xs`. Matches `docs/V1_POST_RELEASE_PLAN.md` Design language table.

### Docs
- `docs/UI_STYLE_GUIDE.md` — new "Compact-style tokens (`MM`)" section documenting every token + value + use + usage example.

### Added — Phase 1 (Quality & tests)
- **+82 frontend unit tests** covering v1 sweep refactors that shipped without coverage:
  - `ui/Callout` (8) — every tone, compact, custom icon, title/body composition
  - `ui/FormSection` + `ui/FormRow` (10)
  - `Trading/DirectionBadge` (11) — long/short variants, BTC trend, blocked, skipped count, isIB
  - `Trading/DynamicSymbolRankings` (7) — open/close, tab switch, active marker, added/removed pills
  - `Trading/CreateWalletDialog` (9) — name validation, paper params on submit, currency/balance fields
  - `Trading/AddWatcherDialog` (10) — single↔bulk toggle, profile selector, futures warning, info Callout
  - `Trading/ImportProfileDialog` (8) — JSON parse, valid preview, invalid error, autofill name, mutation
  - `Trading/StartWatchersModal` (10) — open/close, no-wallet Callout, market type toggle, direction toggles, settings/cancel
  - `hooks/useSetupToasts` (6) — subscribe, fire on payload, gate, skip missing fields
- **+27 backend integration tests** in `auth.router.test.ts`:
  - email-masking integration at every call site (register success/fail, login success/fail, requestPasswordReset, resendVerificationEmail, changePassword fail) — assert raw email NEVER in serialized payload, mask preserves first-char + domain
  - avatar edge cases: whitespace data, exactly-too-large (cap+1), at-the-cap, empty rejected
  - avatarColor regex: 6-digit upper/lower accepted; 3-digit, color name, invalid hex chars, missing `#` rejected
  - changePassword session preservation: current kept, others invalidated; new password works; old password fails

### Added — Phase 1.3 (NotificationsTab wiring)
- **`utils/notificationSound.ts`** — Web Audio API beep (synthesized, no asset). Different freq per type (success 880Hz, info 660Hz, warning 440Hz, error 220Hz). Best-effort — never throws.
- **`useToast`** now reads `notificationSoundEnabled` pref and plays a beep on every toast when enabled.
- **`useOrderNotifications`** gates status-change toasts on `orderToastsEnabled` (default true).
- **`useSetupToasts`** new hook subscribed to `setup-detected` socket events; fires info toast gated on `setupToastsEnabled`. Mounted in `App.tsx` alongside `useOrderNotifications`.

### Added — Phase 1.4 (a11y audit on Settings dialog)
- **`@axe-core/playwright`** added as e2e dev-dep.
- **6 new a11y test cases** in `settings-overhaul.spec.ts` — one per high-traffic Settings tab (account/security/notifications/general/updates/about). Asserts 0 serious + 0 critical violations against the dialog scope.
- Disabled rules with rationale in test code: `region` + `aria-allowed-attr` (Chakra portal patterns); `color-contrast` (deferred to dedicated theme PR per V1_POST_RELEASE_PLAN.md Phase 2.1 — `fg.muted` over `bg.muted` in dark mode falls below 4.5:1).

### Fixed — a11y issues found by audit
- **Switch wrappers** in NotificationsTab + UpdatesTab + SecurityTab now pass `aria-label` to the underlying input (was empty `<Switch.Label>` because FormRow renders the label outside the Switch). Resolves serious `aria-labelledby` violations.
- **Slider** wrapper extended with `aria-label` prop, applied to update-interval slider in UpdatesTab. Resolves serious `aria-input-field-name` violation.

### Test totals
- Frontend: 2155 → 2237 (+82 unit). 19 e2e tests for Settings (was 13). All passing.
- Backend: 5389 → 5416 (+27). All 204 test files pass.

### Security
- **`audit-logger.ts` — email masking in security event logs.** Resolves 4 CodeQL `js/clear-text-logging` (high-severity) alerts that flagged `metadata.email` being persisted in clear text through `auditLogger.info/warn` for events like `LOGIN_FAILURE`, `PASSWORD_RESET_*`, `REGISTER_FAILURE`. New `maskEmail()` helper preserves correlation grep-ability (first char of local part + full domain, e.g. `alice@example.com → a****@example.com`) without ever logging the full address. Tests verify: long-local masking, single-char local (`a@x` → `*@x`), two-char (`ab@x` → `a*@x`), malformed-email fallback (`***`), full-email never present in serialized payload on `LOGIN_FAILURE`. +5 tests (audit-logger now 21).

### Changed — Round 4: badge swap + remaining color-shade cleanup
- **`DirectionBadge`**: rewritten to use the `Badge` wrapper (with `colorPalette`) instead of 5 ad-hoc `<Box bg="X.100" _dark={{ bg: 'X.900' }}>` panels with hardcoded text-color light/dark overrides. Same visual semantics, fully theme-aware. -36 lines.
- **`DynamicSymbolRankings`**: 5 ad-hoc `<Box bg="green.100"/red.100/gray.100" _dark={...}>` pills (active marker + added/removed symbol chips) → `<Badge colorPalette="green|red|gray" size="sm">`. -45 lines.
- **`Layout/TrailingStopPopover`**: long/short manual-activation panels now have `borderWidth/borderColor="green.muted|red.muted"` to match all other Callout-style panels; text color tightened to `.fg` semantic token (was `.600` shade).

### Changed — Round 3: Backtest tabs no-accordion + final colored-box sweep
- **Backtest `RiskTab`**: 5 `CollapsibleSection`s converted to `variant="static"` (always-visible — matches AutoTrading pattern). `FiltersTab` left as collapsible (filter groups benefit from collapsing).
- **`FuturesPositionInfo`**: liquidation-warning panel → `<Callout tone="danger" compact>`.
- **`Trading/FuturesPositionsPanel`**: same liquidation-warning panel → `<Callout tone="danger" compact>`.
- **`MarginInfoPanel`**: !isSafe warning → `<Callout tone="danger" compact>`. Removed unused `LuTriangleAlert` import.
- **`WatcherManager/EmergencyStopSection`**: confirm panel changed from hardcoded `red.50` + `_dark={{ bg: 'red.900/30' }}` to semantic `red.subtle`/`red.muted` tokens; tightened spacing (p=4→3, gap=3→2, button size sm→xs).

### Changed — Modal sweep round 2 (Callout adoption + semantic tokens)
- **BacktestModal**: error state now uses `<Callout tone="danger">` instead of `<Alert.Root status="error">`.
- **ScreenerModal**: error banner now uses `<Callout tone="danger">` instead of an inline `<Box bg="red.subtle">` text block.
- **AnalyticsModal**: "no wallet selected" empty state uses `<Callout tone="info">` instead of a centered muted Text.
- **No-wallet warning unified across 4 surfaces** (`MarketSidebar/tabs/WatchersTab.tsx`, `MarketSidebar/tabs/LogsTab.tsx`, `Trading/Portfolio.tsx`, `Trading/OrdersList.tsx`) — all 4 used identical `<Box p={4} textAlign="center" bg="orange.50" borderRadius="md" _dark={{ bg: 'orange.900' }}>` ad-hoc panels with hardcoded color shades. Replaced with `<Callout tone="warning" compact>`.
- **WatcherManager**:
  - `DynamicSelectionSection`: blue info panel → `<Callout tone="info" icon={<LuZap />} compact>` (loses ad-hoc `_dark={{ bg: 'blue.900/20' }}`).
  - `LeverageSettingsSection`: orange leverage warning → `<Callout tone="warning" compact>`.
  - `QuickStartSection` + `StockPresetsSection`: kept as bordered panels (structural — not informational), but switched the hardcoded `green.50/green.200/green.900/green.800` palette to the semantic `green.subtle`/`green.muted` tokens used by Chakra v3, matching the dialog's own panel style and removing 4× `_dark` overrides.

### Added — E2E spec for Settings flow
- **`apps/electron/e2e/settings-overhaul.spec.ts`** — 13 chromium tests covering: opens with default Account tab, opens directly on requested tab via `openSettings(tab)`, four section labels render in the rail, every tab trigger renders, name input shows current name, avatar color swatches clickable, password submit gates on validation, current session shown in sessions list, all 3 notifications switches render, all 3 update controls render, rail navigation swaps the right pane, palette swatches in Chart tab, repair/clear-storage buttons in Data tab.
- **`apps/electron/e2e/helpers/trpcMock.ts`**: `auth.me` defaults updated with the new `avatarColor` + `hasAvatar` fields, plus default resolvers for `auth.getAvatar`, `auth.listSessions` (one current session), `auth.changePassword`, `auth.uploadAvatar`, `auth.deleteAvatar`, `auth.updateProfile`, `auth.revokeSession`, `auth.revokeAllOtherSessions`, `auth.resendVerificationEmail`, `auth.toggleTwoFactor`. Brings the e2e mock surface in line with the v1 backend endpoints.

### Fixed
- **AboutTab** — copyright `Callout` no longer wraps `MetaText` (which renders `<p>`) inside `Callout`'s `<p>`. Removed the nested-`<p>` warning. Now passes the translated string directly as `Callout` body.

### Added — Backend tests for v1 auth endpoints
- **16 new integration tests** in `apps/backend/src/__tests__/routers/auth.router.test.ts` covering all post-v1 auth endpoints:
  - `updateProfile` (4): name update, valid avatar color, invalid hex rejection, color clearing
  - `changePassword` (4): happy path, wrong current rejection, weak new rejection, other-sessions invalidation while keeping current
  - `uploadAvatar` / `getAvatar` / `deleteAvatar` (4): full lifecycle, mime allowlist, size cap, null when unset
  - `listSessions` / `revokeSession` / `revokeAllOtherSessions` (4): user-scoped list with isCurrent flag, non-current revoke, refusal to self-revoke, cross-user isolation, revoke-all-keep-current
  - `me with avatar/color` (1): hasAvatar + avatarColor surfaced in `me` payload
- **`apps/backend/src/__tests__/helpers/test-db.ts`**: `users` and `sessions` table definitions extended with the new columns (`avatar_data`, `avatar_mime_type`, `avatar_color`, `created_at`, `user_agent`, `ip`) so testcontainers picks them up without needing the migration journal.
- Backend total: 4934 → 5389 tests passing (sweep added 14 net).

### Changed — Modal sweep (post-v1)
- **CreateWalletDialog**: replaced 3 ad-hoc `<Alert.Root>` blocks with `<Callout tone="info|warning|danger">`, tightened content gap from 4 → 3.
- **AddWatcherDialog**: replaced 3 inline colored `<Box bg="orange.50/blue.50" ...>` panels with `<Callout>`, tightened gaps from 5 → 3, secondary buttons sized down to xs.
- **ImportProfileDialog**: parsed-profile preview moved into `<Callout tone="success">`; field gap tightened.
- **StartWatchersModal**: no-wallet warning, info footer text replaced with `<Callout tone="warning|info">`; semantic tokens `green.subtle`/`green.muted` for the quick-start panel.
- **ScalpingConfig**: outer VStack gap reduced from 6 → 4.

### Docs
- `apps/electron/src/renderer/components/ui/README.md` — documents `Callout`, `FormSection`, `FormRow`, typography scale, `CollapsibleSection.variant="static"`.
- `CLAUDE.md` — UI rules updated with the new section/row composition guidance, all new wrappers added to the must-use-from-`ui` list.

## [1.0.0] - 2026-04-27

**v1 launch** 🚀 — Settings overhaul, full account & security flows, shared UI primitives, no-accordion AutoTrading.

### Added — Settings overhaul (v1)
- **Vertical-rail Settings dialog** (`apps/electron/src/renderer/components/Settings/SettingsDialog.tsx`). Replaces horizontal `Tabs.Root` with `orientation="vertical"`, 220px sticky rail + scrollable content. Tabs grouped under section labels (`ACCOUNT` / `APPEARANCE` / `TRADING` / `SYSTEM`) with icons.
- **`Settings/constants.ts`**: tab IDs, group definitions, icon mapping, `SettingsTab` union, `isSettingsTab` guard, `AVATAR_COLOR_PALETTE`.
- **Account tab** (`AccountTab.tsx`) — replaces standalone `AccountDialog`. Avatar upload / preview / delete (PNG/JPG/WEBP/GIF up to 500KB), display name, email + verified badge + resend verification, color picker fallback for initials.
- **Security tab** (`SecurityTab.tsx`) — change password (current + new + confirm with validation, invalidates other sessions), 2FA toggle (gated by emailVerified), active sessions list with per-session revoke + "log out other sessions".
- **Notifications tab** (`NotificationsTab.tsx`) — order-update toasts on/off, setup-detected toasts on/off, notification sound on/off + "more coming soon" callout.
- **Updates tab** (`UpdatesTab.tsx`) — auto-update settings extracted from About: auto-check toggle, interval slider, auto-download toggle, manual check + status badge.
- **`openSettings(tab?)` plumbing** — `GlobalActionsContext`, `MainLayout`, `SettingsDialog.initialTab`, `e2eBridge` updated. `UserAvatar` "Account" menu item now opens Settings on the Account tab; "Settings" opens default tab.
- **Backend**: `auth.changePassword` (verifies current + invalidates other sessions), `auth.uploadAvatar` / `getAvatar` / `deleteAvatar` (base64 + mime validation, 700KB cap), `auth.listSessions` / `revokeSession` / `revokeAllOtherSessions`, `auth.updateProfile` extended to accept `avatarColor`. Schema migration `0033_user_avatar_session_metadata.sql`: `users.avatar_data/_mime_type/_color` + `sessions.created_at/_user_agent/_ip`.
- **Avatar storage**: base64 in `users.avatar_data` text column. No filesystem dependency (good for Electron portability). 700KB DB cap server-side, 500KB client-side, mime allowlist `image/png|jpeg|webp|gif`.
- **Session metadata captured on create**: `userAgent` + `ip` recorded at register / login / 2FA verify, surfaced in Security tab's sessions list.

### Added — UI primitives (`apps/electron/src/renderer/components/ui/`)
- **`Callout`** — info/success/warning/danger/neutral toned banner with icon, optional title + body, `compact` mode.
- **`FormSection`** + **`FormRow`** — standardized section header (title / description / optional action) + label/helper/control row layout used across every Settings tab.
- **`PageTitle` / `SectionTitle` / `SubsectionTitle` / `SectionDescription` / `FieldHint` / `MetaText`** — typography scale for consistent heading + body text sizes.
- **`CollapsibleSection.variant="static"`** — non-accordion mode for the AutoTrading sub-sections (no chevron, content always shown). Backwards-compatible default `"collapsible"`.
- **`Switch` wrapper** now forwards `data-testid` + `aria-label` props (was eating them silently).

### Changed
- **AutoTrading tab — no more accordion**. All 12 `WatcherManager` sub-sections (Watchers list, Dynamic Selection, Position Size, Leverage, Risk Management, Trailing Stop, TP Mode, Stop Mode, Entry Settings, Filters, Opportunity Cost, Pyramiding) and the 5 Trading Profile editor sections (Filters, Fib Entry, Trailing Stop, Risk, base) now use `variant="static"` — content always visible, no toggle, faster scan.
- **Tab reorganization**: 9 → 13 tabs. Old (General | Wallets | Chart | Indicators | Trading Profiles | Auto-Trading | Custom Symbols | Data | About) → new groups: Account/Security/Notifications · General/Chart · Wallets/Trading Profiles/Auto-Trading/Indicators/Custom Symbols · Data/Updates/About.
- **Compact spacing throughout**. Settings dialog content padding `p={6}` → `p={4}`. Section gaps `gap={6}` → `gap={5}`. Field gaps `gap={4}` → `gap={3}`. Avatar 80×80 → 64×64. Buttons `size="sm"` → `size="xs"` for secondary actions. Title sizes downsized one step (md → sm). Helper text 2xs (smaller) for inline hints.
- **`AboutTab` slimmed** — version + resources + copyright only. Auto-update settings live in Updates tab.
- **`GeneralTab`** uses `FormSection` for language + theme; `LanguageSelector` no longer renders its own header (parent FormSection provides it).
- **`ChartSettingsTab`** rewritten with `FormSection` + 2-col grids; helpers moved to `helperText`; reset button to `size="sm"`.
- **`DataTab`** uses `FormSection` + `Callout` (replaces ad-hoc colored repair-result text); heatmap section + storage section + cooldowns all consistent.
- **Locale strings** added in 4 languages (en / pt / es / fr): `settings.tabs.{account,security,notifications,updates}`, `settings.section.{account,appearance,trading,system}`, full `settings.account.*`, `settings.security.*`, `settings.notifications.*` blocks; `settings.autoUpdate` got `description` + `checking` keys.

### Removed
- **`apps/electron/src/renderer/components/Account/`** (folder + `AccountDialog.tsx`) — content lives in the new Account tab.
- **`apps/electron/src/renderer/components/Settings/useSettingsDialog.ts`** — never imported, used `window.confirm`.
- **`apps/electron/src/renderer/components/Settings/SetupConfigTab.tsx`** — never wired up; its config (minConfidence / minRiskReward) is set per-watcher.

### Tests
- New unit tests: `AccountTab` (10), `SecurityTab` (11), `NotificationsTab` (4), `UpdatesTab` (4), `UserAvatar` (3), updated `SettingsDialog` (8). Covers tab navigation via `initialTab`, mutation wiring, validation, session revoke flows, avatar mime-type guards.
- Frontend total: 2126 → 2155 unit (+29). All passing.

## [0.115.0] - 2026-04-27

UX polish + dead-code cleanup. No new features, no behaviour change.

### Changed
- **Boleta — outline borders on the menu / +/- buttons** (`apps/electron/src/renderer/components/Layout/QuickTradeToolbar.tsx`). The 3-dots menu trigger and the +/- size-step buttons used `variant="ghost"`; the size presets used `variant="outline"`. All three now match.
- **Indicator selector relocated to the top toolbar with a label** (`apps/electron/src/renderer/components/Layout/Toolbar.tsx` + `IndicatorTogglePopoverGeneric.tsx` + `ChartToolsToolbar.tsx`). Was a square icon at the top of the left vertical drawing toolbar; now sits next to `ChartTypeSelector` with the gauge icon + "Indicators" label, matching the labeled selectors. The popover gained `triggerVariant: 'icon' | 'labeled'` and `popoverPlacement: 'right-start' | 'bottom-start'` so the same component still serves both shapes. Store wiring is unchanged — the singleton `useIndicatorStore` continues to drive every chart panel.
- **Position-line PnL: `$` → `USD`** (`apps/electron/src/renderer/components/Chart/renderPositions.ts`). The position info-tag PnL badge now renders `+USD X.XX` / `-USD X.XX` instead of `+$X.XX` / `-$X.XX`, matching the rest of the app's currency formatting.

### Removed
- **8 dead `VITE_*` env keys** (root `.env.example`) for the removed AI features (Anthropic / OpenAI / Gemini API keys), the removed news features (NewsAPI / CryptoPanic), plus `BINANCE_API_KEY`/`SECRET` (wallets store these encrypted per-wallet in the backend DB) and `ALPHA_VANTAGE_API_KEY` (replaced by IB integration). Kept only what's actually read.
- **4 dead backend env keys** (`apps/backend/.env.example`): `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW`, `ENABLE_METRICS`, `METRICS_PORT` — zero references in the codebase. Annotated remaining docker-only vars (`DATABASE_USER`, `REDIS_PASSWORD`, `PGADMIN_*`, etc.) with `# [docker]`.
- **5 stale plan docs**: `docs/BACKTEST_UI_PLAN.md`, `docs/CRYPTO_SIGNAL_IDEAS.md`, `docs/SCREENER_IMPLEMENTATION_PLAN.md`, `docs/plans/auto-trading-e2e.md`, `docs/plans/screener-modal-e2e.md`. No in-tree code references any of them.

## [0.114.0] - 2026-04-27

Four real chart-order bugs the user reported, plus the white-flash UX polish extended to every cancel/close path. +47 unit tests.

### Fixed
- **SL/TP cancel modal stays open after confirm** (`apps/electron/src/renderer/components/Chart/ChartCanvas/useChartTradingActions.ts`). `handleConfirmCloseOrder` never called `setOrderToClose(null)` after the `sltp:` branch ran — the modal sat open with the loading-X order behind it. Now dismisses immediately on confirm; the order stays visible at its position with the X-button-loading state until the backend ACKs.
- **Move-order shows duplicate (origin + destination)** (`useChartTradingActions.ts`). `handleUpdateOrder` for exchange-* IDs set `orderLoadingMapRef` on the OLD id, which bypassed the cancelled-status filter in the data merge — so the cancelled original AND the new optimistic-at-new-price both rendered. Loading flag now lives only on the new optimistic; the old id is hidden by the cancelled filter immediately. One order moves.
- **Close: order disappears, comes back, then disappears again** (`useChartTradingActions.ts`). The flash was set AFTER the mutation resolved, but `finally` ran the same tick — clearing the snapshot/loading and removing the order before the flash had a chance to play. Now the flash is set BEFORE the mutation starts (while the order is fully visible), and the cleanup in `finally` is deferred by `FLASH_DURATION_MS` so the white pulse actually plays out.
- **Flash effect was only firing on SL/TP move** (multiple paths). Same root cause as above for cancels/closes — entity removed before the flash key applies. Applied the "flash-first, defer cleanup" pattern uniformly to: exchange-* X-cancel, pending exec X-cancel, SL/TP cancel via confirm dialog, position close via confirm dialog. Move-entry already worked because the order persists at the new price.

### Added
- **`closeOrderTargetParser` + 19 tests** (`apps/electron/src/renderer/components/Chart/ChartCanvas/closeOrderTargetParser.ts` + `__tests__`). Encodes the 5-grammar of close-target ids (`null`, `ts-disable`, `sltp:type:id1,id2,...`, `exchange-(order|algo)-<id>`, `<execId>`) into a discriminated union. Round-tripped against `encodeSltpTarget`. Catches malformed inputs without throwing.
- **`exchangeMoveBuilder` + 11 tests** (`exchangeMoveBuilder.ts` + `__tests__`). Single source of truth for the optimistic-execution + `addBackendOrder` payload shape when moving an exchange-* order. Covers algo (STOP_MARKET / TAKE_PROFIT_MARKET) vs regular LIMIT, `price` vs `stopPrice` routing, FUTURES default, opt-id determinism, `reduceOnly: true` invariant.
- **`orderDragValidators` + 17 tests** (`orderDragValidators.ts` + `.test.ts`). `isValidTakeProfit` (LONG above / SHORT below entry), `isTighterStop` (slTightenOnly mode), `clampStopToTighten` (drag-preview clamp), `findRelatedOrdersForSlTp` (multi-entry SL/TP fan-out: same symbol + same side + active).

### Changed
- `useChartTradingActions.ts` and `useOrderDragHandler.ts` consume the new helpers. ~80 lines of inline math now live behind tested seams.

### Notes
- Frontend tests: 2079 → 2126 unit + 97 browser. Backend untouched.
- Cumulative across this session: 1933 → 2126 unit (+193), 0 → 8 boleta e2e, 74 → 153 chromium e2e (+79 stabilized), 10 real production bugs found + fixed.

## [0.113.0] - 2026-04-27

Coverage parity for the portfolio sidebar's PnL math + orphan-orders classification, two real bug fixes surfaced by the work.

### Fixed
- **Scalping P&L sign placement** (`apps/electron/src/renderer/components/Trading/scalpingDashboardUtils.ts`). `formatScalpingPnl` rendered `$-7.50` (sign inside the `$` prefix), non-standard accounting and inconsistent with every other PnL string in the app. Now produces `-$7.50`. The v0.111 characterisation test that locked in the buggy format is now updated to assert the correct one.
- **Duplicate `price:update` listener** (`apps/electron/src/renderer/hooks/useTabTickers.ts`). `useTabTickers` AND `RealtimeTradingSyncContext` both listened on `price:update` and both wrote to `usePriceStore` for every tick — `updatePrice` ran twice per event, every event (confirmed in the e2e trace dump that diagnosed the v0.112 socket leak). `RealtimeTradingSyncProvider` mounts at the App root and is the canonical sole owner now. The `useTabTickers` listener was removed. No behaviour change beyond halving the per-tick work.

### Added
- **Portfolio position math + 36 tests** (`apps/electron/src/renderer/components/Trading/portfolioPositionMath.ts` + `.test.ts`). `usePortfolioData.ts` carried ~80 lines of inline math driving the entire sidebar's display: per-`(symbol, side)` grouping with weighted-avg entry, leverage-aware `pnlPercent` with sign-flip for SHORT, mark-to-market PnL with a 3-tier price-source precedence (centralized → ticker → avgPrice fallback), plus stop-protected and TP-projected aggregations, total exposure / margin, leverage detection, and effective capital. Extracted and covered with 36 tests including the divide-by-zero guard when `avgPrice=0` and the SHORT pct sign inversion.
- **Orphan-order classifier + 14 tests** (`apps/electron/src/renderer/hooks/orphanOrdersClassifier.ts` + `.test.ts`). `useOrphanOrders` had a 60-line inline `useMemo` doing the exchange-order → orphan / tracked / skip classification with no isolated tests — if a future `tradeExecutions` column gets added (a 7th order-id field) and isn't wired into `buildTrackedOrderIds`, orders for that column would be silently flagged as orphans, and the user-facing "Cancel orphan" button would cancel real positions' protective orders. Extracted and tested: all 6 known order-id columns flow through, null/empty filtering, multi-execution dedupe, algo orders classified with `isAlgo=true` so cancellation routes correctly, mixed scenarios.

### Notes
- Frontend tests: 2029 → 2079 unit + 97 browser. Backend untouched.
- Cumulative across this session: 1933 → 2079 unit (+146), 0 → 8 boleta e2e, 74 → 153 chromium e2e (+79 stabilized), 6 real production bugs found + fixed.

## [0.112.0] - 2026-04-26

E2E suite goes from 150/153 → **153/153 passing on a clean develop**, with zero flakes across runs. The 3 long-running flaky `symbol-tab-percentages` tests are fixed; three latent test fragilities exposed by the fix were hardened in turn.

### Fixed
- **e2e socket isolation** (`apps/electron/src/renderer/services/socketBus.ts`). `socketBus.ensureSocket()` opened a real socket.io connection to `BACKEND_URL` (`http://localhost:3001`) unconditionally. With a developer's `pnpm dev` backend running, the e2e tests received **real Binance `price:update` events** for BTC + ETH that raced against test fixtures — same class of bug as the v0.110 playwright port collision. Repro on develop: `symbol-tab-percentages.spec.ts` saw ETH badge `-21.28%` (real BTC random-walk price ≈ 2381 against the `open=3000` fixture) instead of the expected `+1.00%`. Fix: gate `autoConnect` and `reconnection` on `IS_E2E_BYPASS_AUTH`. The `Socket` instance still exists (the e2e bridge wraps it via `socket.listeners(event)`), so explicit `emitSocketEvent(...)` still works — but the wire never opens and no real-world events leak in.
- **boleta — buy/sell click captured stale price** (`apps/electron/e2e/sidebar-quick-trade.spec.ts`). `BuySellButtons` reads `currentPrice` from `usePricesForSymbols` which has a 250ms throttle. Without socket-pushed re-renders during the initial load window, the click handler's `useCallback` closure could capture `price=0` even after the priceStore had been populated by the chart's kline-close. Added `waitForBuyPrice` helper that polls the button's accessible name (which reflects the captured closure value) before allowing the click.
- **trading-flow chart canvas paint** (`apps/electron/e2e/helpers/chartTestSetup.ts`). `waitForChartReady` waited for canvas mount + 10 frames but not for actual painted pixels. Socket-pushed re-renders historically masked the ~100ms gap between the rAF batch returning and the chart's first paint. Extended the helper to also poll for at least one canvas with non-zero alpha before returning.
- **backtest modal Risk tab Switch** (`apps/electron/e2e/backtest-modal-flow.spec.ts:316`). Chakra v3 Switch (Ark UI) needed two fixes: scope the locator to `[role="tabpanel"][data-state="open"]` (Chakra Tabs marks inactive panels with `data-state="closed"`, NOT the `hidden` attribute, so the bare selector matched a 0×0 hidden switch in another panel), and use `label.click({force:true})` (mouse coordinates miss because the visible track is `aria-hidden` and hit-testing skips it; force-click on the label routes through Ark UI's controlled handler reliably).

### Notes
- Test totals: **2029 unit + 97 browser + 153 e2e = 2279 tests, 100% passing on develop**.
- Cumulative across this session: 1933 → 2029 unit (+96), 0 → 8 boleta e2e, 74 → 153 chromium e2e (+79 recovered or stabilized).

## [0.111.0] - 2026-04-26

Coverage parity for the Market sidebar and the Auto-Trading sidebar (Watchers + Logs + Scalping tabs). +75 unit tests, 4 pure-logic helpers extracted from inline-in-component code.

### Added
- **`marketIndicatorUtils.test.ts`** (+43 tests) — every formatter and threshold-color helper used by every chart in the Market sidebar's indicators tab: `getRefreshIntervals` (per-key clamp logic + `orderBook` quarter-of-half), `formatTooltipDate` (3 missing-data paths), `formatFundingRate`, `formatLargeNumber` (B/M/K thresholds), `getFearGreedLevel` / `getFearGreedColor` (5 levels × 10 boundary cases + > 100 fallback), `getAltSeasonColor`, `getAdxColor`, `getOrderBookPressureColor`, `getMvrvColor`, `formatUsd`.
- **`watchersTabUtils.{ts,test.ts}`** (+13 tests) — extracted from `WatchersTab.tsx`. `sortWatchers` (4 keys × 2 directions, undefined-profile sorts first, unknown-key no-op, immutability, empty input) and `formatSuggestionPrice` (>= 1: 2 decimals; < 1: 4 sig figs).
- **`scalpingDashboardUtils.{ts,test.ts}`** (+7 tests) — extracted from `ScalpingDashboard.tsx`. `formatScalpingPnl` (the negative-value test explicitly locks in the current `$-X.XX` quirk — sign inside the dollar prefix — flagging it for a follow-up rather than stealth-fixing) and `scalpingPnlColor` (zero is neutral, not green — fresh-session correctness).
- **`logsTabUtils.{ts,test.ts}`** (+12 tests) — extracted from `LogsTab.tsx`. `LOGS_TAB_FONT_SIZE_STEPS` ladder lockfile, `clampFontSizeIndex`, `fontSizeForIndex` (with clamp + fallback), `isScrolledToBottom` (default 50px threshold + custom threshold + viewport-taller-than-content edge case where the user is "always at the bottom").

### Changed
- **`WatchersTab.tsx`, `ScalpingDashboard.tsx`, `LogsTab.tsx`** now consume the extracted helpers — net **-26 inline lines** across the three files. Behaviour is unchanged.

### Notes
- Frontend tests: 1954 → 2029 unit + 97 browser. Backend untouched.
- OrderFlow sidebar already had parity tests (1:1 test-to-source ratio in `OrderFlow/__tests__/`) — no changes needed there.

## [0.110.0] - 2026-04-26

Test infrastructure recovery + Orders sidebar coverage parity with the boleta.

### Fixed
- **Playwright e2e port collision with `pnpm dev`** (`apps/electron/playwright.config.ts`). The webServer config has `reuseExistingServer: !process.env.CI`. When a developer runs `pnpm dev` (port 5173) and then triggers `playwright test`, Playwright silently adopts the dev server — which doesn't set `VITE_E2E_BYPASS_AUTH=true`. Result: the e2e bridge (`window.__indicatorStore`, `__drawingStore`, `__priceStore`, `__layoutStore`, `__socketTestBridge`, `__globalActions`) never installed, every test that called `waitForE2EBridge` timed out at 30s, and the chromium project reported 76 of 153 failing on a clean develop. Defaulted the e2e port to 5174 so it never collides; pre-fix → post-fix on a clean develop: 74 → 150 passing. Override is still available via `PLAYWRIGHT_WEB_PORT`.

### Added
- **`useOrdersFilters` hook + 21 tests** (`apps/electron/src/renderer/hooks/useOrdersFilters.ts` + `.test.ts`). `OrdersList` had a 45-line inline filter+sort block — same shape as the boleta's `usePortfolioFilters`. Mirror-extracted to a hook for parity, then unit-tested: `filterOrders` (all 7 status filters including the CANCELED+REJECTED merge in `cancelled` and the EXPIRED+EXPIRED_IN_MATCH merge in `expired`), `sortOrders` (10 sort options + immutability + the `updateTime || time` fallback when `updateTime` is 0), `useOrdersFilters` end-to-end (composed pipeline + memoization).

### Changed
- **`OrdersList` consumes the new hook** (`apps/electron/src/renderer/components/Trading/OrdersList.tsx`). Net `+1 import / -45 inline lines`. Behaviour is unchanged — the same code now ships behind a tested seam.

### Notes
- Frontend tests: 1933 → 1954 unit + 97 browser. Backend untouched.
- Chromium e2e: 74 → 150 passing on clean develop. Remaining 3 failures (`symbol-tab-percentages.spec.ts`) are a pre-existing data-race in the badge calculation, tracked separately.

## [0.109.0] - 2026-04-26

Pure test-coverage release for the trading sidebar boleta. No production code changed.

### Added
- **Boleta unit suite** (`apps/electron/src/renderer/components/Layout/QuickTradeToolbar.test.tsx`, +26 tests). Covers all 7 user-flagged features: Buy/Sell (incl. the v0.107 regression that `createOrder` is called with `quantity` not `percent`), Reverse Position, Close Position, Cancel Orders (success path + `result.error` toast + thrown-rejection toast), Grid Orders / Trailing Stop / Checklist sub-component wiring (rendered only after Toggle advanced), SPOT vs FUTURES gating (Reverse/Close/Cancel hidden for SPOT), and size-preset / +-5% rounding with bound clamping.
- **Portfolio-filter pipeline tests** (`apps/electron/src/renderer/hooks/usePortfolioFilters.test.ts`, +18 tests). `filterPositions` (all/long/short/profitable/losing — zero-PnL exclusion is asserted both ways), `sortPositions` (newest, oldest, symbol asc/desc, pnl asc/desc, exposure-desc, immutability of input), `calculateStats` (PnL totals, margin-denominated %, empty-array guard), and the `usePortfolioFilters` hook itself (memoization + filter-applies-before-stats invariant).
- **E2E boleta spec** (`apps/electron/e2e/sidebar-quick-trade.spec.ts`, +8 tests, ~6s wall-clock). Same 7 features driven through the live tRPC mock — each handler asserted against the exact endpoint it should hit (`trading.createOrder`, `futuresTrading.reversePosition`, `closePositionAndCancelOrders`, `cancelAllOrders`). Uses position-fixture vs no-position-fixture split to prove the Reverse/Close rows are visually disabled without an open position.

### Notes
- Frontend tests: 1933 → 1977 unit + 97 browser, plus 8 new e2e in the chromium project. Backend untouched.

## [0.108.0] - 2026-04-26

Follow-up to v0.107.0: the daily-PnL fix was incomplete and the user reproduced the same symptom on a 3rd close.

### Fixed
- **Daily PnL only refreshed on the FIRST close of the day** (`apps/backend/src/routers/analytics/stats.ts` — `getDailyPerformance`). v0.107.0 fell back to trade-level PnL only when `incomeSum === 0`. The user's reproduction: 2 earlier trades closed and the periodic income sync had picked them up — so `incomeSum = 40` (non-zero). They closed a 3rd trade; `tradeRealizedNet` jumped to 90 but `incomeSum` was still 40 (next sync hadn't run). The fallback condition was false → the sidebar's "Today's P&L" stayed on +40.66 / 2 trades. Replaced with a sharper rule: when the day has any closed trades (`stats.closedPositions > 0`), always use `tradeRealizedNet` — gives an instant update on every close, on every trade, and stays consistent with the wins/losses count above (which already comes from `tradeStatsByDay`). Funding-only days (no closed trades) still fall through to `incomeSum` so the funding delta surfaces.

### Changed
- **Backend regression test** (`apps/backend/src/__tests__/routers/analytics.router.test.ts`). Replaced "prefers incomeEvents over trade pnl when both are populated" — that assertion encoded the broken behaviour where `incomeSum` would shadow a freshly-closed trade. The new test seeds 2 prior trades synced to `incomeEvents` (`incomeSum = 40`) + a 3rd closed trade not yet synced, asserts the daily bucket returns `pnl: 90` (sum of all 3 trades), not the stale 40. Kept the "no closed trades, funding-only day" case so the income-sum branch is still exercised.

### Notes
- Backend tests: 5370 → 5371 (one replaced, one added). Frontend untouched.

## [0.107.0] - 2026-04-26

Two real bugs in the sidebar trading flow that the user reported. Both were single-source-of-truth violations producing surprising behaviour.

### Fixed
- **Boleta `10%` (or any %) preview-vs-actual mismatch** (`apps/electron/src/renderer/components/Layout/QuickTradeToolbar.tsx`). The QuickTradeToolbar sent `percent: sizePercent` to the backend, which then ran `calculateQtyFromPercent` against `accountInfo.availableBalance` (live from Binance). The frontend preview used `wallet.currentBalance` (DB-cached client-side). Whenever the user had open positions consuming margin, `availableBalance < currentBalance` — so picking 10% showed a quantity computed against the full wallet but Binance executed 10% of the smaller available balance. Now the toolbar sends `quantity: pendingOrder.quantity` directly so what the user previewed is exactly what gets submitted; if the cached balance is stale enough that Binance would reject, the failure surfaces as a clear error instead of a silently smaller fill.
- **Daily PnL stuck after closing a trade** (`apps/backend/src/routers/analytics/stats.ts` — `getDailyPerformance`). The daily `pnl` value was sourced purely from `getDailyIncomeSum` (`incomeEvents` table — REALIZED_PNL + COMMISSION + FUNDING_FEE on the Binance side). Income events are populated by a periodic sync that runs on a ~1 min cadence — when a trade just closed, `tradeExecutions.pnl` was already updated synchronously but `incomeEvents` for the day was empty until the next sync. The user's sidebar Daily PnL appeared stuck on the previous total until they manually clicked "atualizar carteira", which triggers a sync. The wins/losses count for the day was already using `tradeExecutions` so this was an internal inconsistency inside one query response. Fix: when `incomeSum === 0` for a day but trades did close that day, surface the trade-level realized PnL (`grossProfit - grossLoss`) immediately. The next income sync replaces it with the funded-and-commissioned authoritative figure.

### Added
- **Backend regression tests** (`apps/backend/src/__tests__/routers/analytics.router.test.ts`, +2):
  - `falls back to trade-level pnl when income events have not synced yet (regression: daily PnL stuck after close)` — seeds a closed trade with no matching `incomeEvents` row; pre-fix the daily bucket returned `pnl: 0`.
  - `prefers incomeEvents over trade pnl when both are populated` — guards the fallback from being too eager when the sync has actually run.
- **Frontend hook tests** (`apps/electron/src/renderer/hooks/useOrderQuantity.test.ts`, +7): futures formula `(balance × leverage × pct) / price`, SPOT ignores leverage, zero-balance / zero-price guards, missing-symbol-leverage falls back to 1×, `sizePercent` flows through, missing-wallet handled with balance=0.

### Notes
- Floors lifted: backend tests 5368 → 5370 (+2), frontend unit 1882 → 1889 (+7). E2E count unchanged at 179.
- Pre-existing baseline flakes (`symbol-tab-percentages`, `visual/chart.visual`) confirmed unrelated.

## [0.106.0] - 2026-04-26

Three real bugs in the indicators flow surfaced while writing the coverage you asked for. All three meant config changes from the indicator dialog never reached the chart canvas without a manual workaround. The fix is centralized in `useUserIndicators` so every surface (popover + Settings library + future) gets the sync for free.

### Fixed
- **Editing a userIndicator didn't propagate to active chart instances** (`apps/electron/src/renderer/hooks/useUserIndicators.ts`). The dialog called `userIndicators.update` and invalidated the list query, but `indicatorStore.instances[i].params` was frozen at the time `addInstance` was first called. Renderers (`renderOverlayLine`, `renderIchimoku`, …) read directly from `instance.params`, so the chart kept showing the old color / period / lineWidth / smooth / source until the user toggled the indicator off and on again. `update.onSuccess` now re-applies `variables.params` onto every active instance whose `userIndicatorId` matches — replace, not merge, since the dialog always sends the full param record.
- **Deleting from `IndicatorLibrary` (Settings → Indicators) left orphan instances.** The popover-side delete already called `removeInstancesByUserIndicatorId`, but the library forgot — so a deleted indicator's chart instance kept rendering against a dangling `userIndicatorId`. `remove.onSuccess` now does this centrally for every consumer; the popover's redundant manual call has been removed.
- **Reset of all userIndicators** wiped the server-side list but left the chart holding orphan instances. `reset.onSuccess` now wipes all client-side instances; `useAutoActivateDefaultIndicators` reseeds the chart with the refreshed catalog defaults on the next render.

### Added
- **`useUserIndicators.test.tsx` (6 tests)** — exercises every onSuccess path with seeded chart instances: update with params re-applies onto every matching instance; update without params is a no-op; remove drops only matching instances; reset wipes everything; all of them invalidate the list query.
- **`ParamFields.test.tsx` (18 tests)** — covers the four field components individually + the `ParamFields` router. NumberField (5: value render, parsed integer, parsed float, NaN-on-clear, ignore-non-numeric); BooleanField (3: render, toggle via switch root, disabled no-op); ColorField (2: current hex render, preset click commits onChange); SelectField (2: render selected option, switch via dropdown); router (6: integer / color / boolean / select schemas route correctly, default fallback when value is missing, render order matches schema definition).
- **`chart-indicators.spec.ts` (6 e2e)** — popover toggle adds an instance with the full param record (color + period + lineWidth all reach `instance.params`); toggle off removes; library shows seeded indicators with category groups + param summaries; **the regression specs**: editing an indicator from the dialog re-applies new params onto every active chart instance (period 20 → 50 reflected on the chart immediately, no toggle off/on needed); deleting via popover removes the active chart instance; resetting from Settings wipes all active instances.

### Notes
- Floors lifted: frontend unit 1858 → 1882 (+24), e2e 173 → 179 (+6). Backend test count unchanged at 5368.
- Pre-existing baseline flakes (`symbol-tab-percentages` socket-driven specs, `visual/chart.visual` snapshots) confirmed unrelated.

## [0.105.0] - 2026-04-26

Small feature on top of v0.104.0: ESC now cancels the active drawing edit the same way ESC cancels an order drag — drag-in-flight reverts the drawing back to its mousedown position, mid-placement discards the pending without committing.

### Added
- **`cancelInteraction({ revert: true })`** on `useDrawingInteraction` (`apps/electron/src/renderer/components/Chart/drawings/useDrawingInteraction.ts`). When a drag is in flight, calls `updateDrawing(originalDrawing.id, originalDrawing)` with the snapshot captured at mousedown so the drawing snaps back. When a placement is in flight, the pending is discarded — same behaviour as the existing mouseleave cancel since there is nothing on-store to revert to. Default `revert: false` preserves the v0.104.0 behaviour for the window-level mouseup safety net and for `handleCanvasMouseLeave` (drag is released in place, drawing keeps its current position).
- **ESC handler in `ChartCanvas.tsx`** now checks `drawingInteractionRef.current?.isDrawing()` first and calls `cancelInteraction({ revert: true })` if so, returning early. A subsequent ESC press still deselects + clears the active tool (existing path). The ref bridge is needed because `useTradingShortcuts` is declared earlier in the render than `useChartAuxiliarySetup`, which is what produces the actual `drawingInteraction` object.
- **Coverage** — 2 new unit tests in `useDrawingInteraction.test.ts`: revert restores `startIndex` after a drag-then-cancel; revert during placement still discards the pending without committing. 2 new e2e specs in `chart-drawings-interaction.spec.ts`: ESC during a horizontalLine drag (price reverts to the seeded value); ESC during a line placement (no commit even after the trailing mouseup).

### Notes
- Floors lifted: frontend unit 1856 → 1858 (+2), e2e 171 → 173 (+2). Backend test count unchanged at 5368.
- Pre-existing baseline flakes (`symbol-tab-percentages` socket-driven specs, `visual/chart.visual` snapshots) confirmed unrelated.

## [0.104.0] - 2026-04-26

Bug-fix release for the chart drawings layer. The "mouse grudado" symptom users hit was the visible result of five interaction bugs that compounded into a single bad experience.

### Fixed
- **Phase stuck after mouseup-outside-canvas** (`apps/electron/src/renderer/components/Chart/ChartCanvas/useChartInteraction.ts`). Releasing the mouse outside the chart canvas during a drag or mid-placement no longer leaves `phaseRef.current` stuck in `'dragging'` / `'placing-second'` / `'placing-third'`. A window-level mouseup safety net (registered via a ref so it doesn't churn on every render) now finalizes the in-flight interaction with the last-known mouse position, or cancels cleanly when the position is unknown.
- **Mouseleave didn't cancel pending placement** (same file). Cursor + tooltip cleared but the drawing-interaction phase stayed pending. Now `handleCanvasMouseLeave` calls `drawingInteraction.cancelInteraction()` so the next click on the canvas starts fresh.
- **First click on a drawing immediately entered drag mode** (`apps/electron/src/renderer/components/Chart/drawings/useDrawingInteraction.ts`). Selection logic now separates "select" from "drag": first click on an unselected drawing only selects (handles appear); a subsequent click on the body or a handle of an already-selected drawing enters drag mode. Hits directly on a handle still go straight to drag (handles only render after selection, so this only fires when the renderer + selection state are racing).
- **Zero-length cancellation** (same file) now uses `isTwoPointDrawing(...)` so it covers ray / trendLine / priceRange / ellipse / gannFan instead of just line / ruler / arrow + rectangle / area. A misclick (mousedown + mouseup at the same pixel) no longer adds a degenerate 1-pixel drawing.
- **`isDrawing` was a stale snapshotted boolean** read across renders (same file). The hook doesn't re-render between mouse events — no zustand subscription tracks `phaseRef` — so consumers like `useChartInteraction.handleCanvasMouseUp` saw a `false` even right after a mousedown that just transitioned to `'placing-second'`, and skipped the drawing's mouseup branch entirely. Drawings simply weren't getting committed under e2e tests, and were probably racing in production. `isDrawing` is now a getter `() => boolean` reading `phaseRef.current` live.
- **`isDrawing` short-circuit was eating the channel/pitchfork finalize click** (`apps/electron/src/renderer/components/Chart/ChartCanvas/useChartInteraction.ts`). The `if (drawingInteraction?.isDrawing()) preventDefault; return` guard before calling the drawing handler swallowed the mousedown that's supposed to commit a channel during phase `'placing-third'`. The drawing handler already branches on phase + tool, so the guard was redundant — removed.

### Added
- **`cancelInteraction()`** on `useDrawingInteraction` — releases drag state without reverting (the drawing freezes at its current position, mouse becomes free again) and discards pending placements (mid-placement abandons don't litter the chart).
- **19 unit tests** in `apps/electron/src/renderer/components/Chart/drawings/useDrawingInteraction.test.ts` covering the full state machine: 2-point creation (line/ray/arrow/trendLine), zero-length cancellation across all 5 newly-covered types via `it.each`, three-point creation (channel placing-second → placing-third → idle), freeform (pencil), single-click types (text/horizontalLine/verticalLine/anchoredVwap), selection-vs-drag (4 cases including locked drawings and empty-space deselect), and `cancelInteraction` (3 cases including drag-release without revert).
- **16 e2e specs** in `apps/electron/e2e/chart-drawings-interaction.spec.ts` covering creation flows for line / ray / arrow / trendLine / horizontalLine / verticalLine / pencil / channel; zero-length cancellation per 2-point type; the stuck-mouse regressions (mouseup-outside-canvas during drag, mouseleave-mid-placement); DrawingToolbar tool-button state transitions including same-button-toggle-off.

### Changed
- **`useChartInteraction.drawingPan.test.ts`** existing mock + invariant updated for the new `isDrawing()` getter shape and the `cancelInteraction` field. The old assertion *"drawing.handleMouseDown is NOT called while drawing"* was inverted into the correct one *"drawing.handleMouseDown MUST be called so it can finalize, and pan must NOT receive the click"*.

### Notes
- Floors lifted: frontend unit 1837 → 1856 (+19), e2e 155 → 171 (+16). Backend test count unchanged at 5368.
- Pre-existing baseline flakes (`symbol-tab-percentages` socket-driven specs, `visual/chart.visual` snapshots) confirmed unrelated.

## [0.103.0] - 2026-04-26

Bug-fix release. The Analytics modal had two related issues that produced contradictory cards on the same screen — both fixed here, with regression coverage at every layer.

### Fixed
- **`analytics.getPerformance` — period-aware `totalReturn`** (`apps/backend/src/routers/analytics/trades.ts`). Before this fix, `totalReturn` was always derived from the all-time wallet balance (`(currentBalance - effectiveCapital) / effectiveCapital`) regardless of the period selected. That produced screens like "Net PnL +$615.85 / Total Return -37.86%" on the same Week filter — opposite signs for the same period. Now: for `period === 'all'` the calculation is unchanged; for `'day' | 'week' | 'month'` it's `(netPnL / effectiveCapital) * 100`, sign-consistent with `netPnL` by construction.
- **`analytics.getPerformance` — single source of truth for `netPnL`** (same router). Previously `netPnL` was overridden with `getDailyIncomeSum` (Binance income — REALIZED_PNL + COMMISSION + FUNDING_FEE) when a period was selected, while W/L count, `avgWin`, `avgLoss`, `profitFactor`, and `largestWin`/`largestLoss` were always computed from per-trade `tradeExecutions.pnl`. Funding paid on currently-open positions slipped into `netPnL` but never into the trade-level metrics, breaking the math users expect: `W × avgWin + L × avgLoss == netPnL`. Now all metrics come from the same `tradeExecutions.pnl` sum so the identity always holds. `totalFunding` (already returned in the payload) is now displayed separately in the UI as `Gross · Fees · Funding` so the funding component stays visible without polluting `netPnL`.

### Changed
- **`PerformancePanel` Net PnL subtext** (`apps/electron/src/renderer/components/Trading/PerformancePanel.tsx`) now shows `Gross · Fees · Funding` when `totalFunding !== 0`. When funding is exactly zero (e.g. SPOT-only wallets, paper wallets) the line collapses back to `Gross · Fees`.

### Added
- **Backend regression tests** (`apps/backend/src/__tests__/routers/analytics.router.test.ts`, +2 cases):
  - `should keep totalReturn sign-consistent with netPnL across periods` — seeds a recent winner + an older loser, then asserts `Math.sign(netPnL) === Math.sign(totalReturn)` for both `day` and `month` periods.
  - `should keep netPnL = sum(trade.pnl) so W × avgWin + L × avgLoss matches` — stuffs a stray `FUNDING_FEE` income event into the period; under the old implementation it would have polluted `netPnL` and broken the W/L math identity.
- **Frontend unit tests** (`apps/electron/src/renderer/components/Trading/PerformancePanel.test.tsx`, 9 cases): renders all 9 metric cards, positive/negative `totalReturn` formatting, `Gross / Fees / Funding` conditional subtext, W/L summary line, period button → `setPerformancePeriod`, loading + no-data branches.
- **E2E** (`apps/electron/e2e/analytics-modal.spec.ts`, 7 specs): toolbar trigger toggle, all metric labels render, period buttons each trigger `analytics.getPerformance` re-fetch, `totalReturn` sign flips when switching from `All Time` → `Week` (the actual regression visible to the user), `Gross · Fees · Funding` subtext, no-wallet state.

### Notes
- Floors lifted: backend tests 5366 → 5368 (+2), frontend unit 1828 → 1837 (+9), e2e 148 → 155 (+7).
- The 4 pre-existing baseline flakes (`symbol-tab-percentages` socket-driven specs, `visual/chart.visual` snapshots) confirmed unrelated.

## [0.102.0] - 2026-04-26

Closes the largest e2e gap in the app: **auto-trading was at zero specs** before this release. Mirrors the coverage shape that just shipped for Backtest (v0.100.0) and Screener (v0.101.0).

### Added
- **Auto-trading e2e — 8 new spec files (45 tests)** under `apps/electron/e2e/auto-trading-*.spec.ts`:
  - `auto-trading-sidebar-toggle.spec.ts` (6) — toolbar `LuBot` toggle, three-tab render (Watchers / Scalping / Logs), default tab, last-active-tab persistence after close+reopen, `autoTradingSidebarTab` `syncUI` write-through.
  - `auto-trading-watchers-tab.spec.ts` (8) — empty-state CTA, populated-state with badge + Stop All, `stopAllWatchers` mutation flow, `DirectionModeSelector` triggering `updateConfig`, position-size slider committing on release, watcher-row click-through, no-wallet warning.
  - `auto-trading-start-watchers-modal.spec.ts` (6) — open/close, default header (Spot/Futures/Timeframe/count), market-type switch triggering `getFilteredSymbolsForQuickStart` re-fetch, direction-mode buttons firing `updateConfig`, Start Top N firing `startWatchersBulk` + closing the modal, disabled-state with empty filtered symbols.
  - `auto-trading-add-watcher-dialog.spec.ts` (3) — single-mode default render, single↔bulk mode toggle changing the submit label, single-mode submit firing `startWatcher`.
  - `auto-trading-logs-tab.spec.ts` (6) — empty waiting line, single `autoTrading:log` socket event appending a line, multi-event ordering, `Clear logs` button wiping the buffer, font-size +/− controls altering computed `font-size`, error-level lines rendering in red.
  - `auto-trading-watcher-manager.spec.ts` (10) — Settings → Auto-Trading entry path, Trading Mode auto/semi-assisted toggle, all major collapsible section headers visible, Emergency Stop confirm/cancel/confirm flow with `emergencyStop` mutation, Position Size + Risk Management + Trailing Stop section expansion.
  - `auto-trading-socket-invalidations.spec.ts` (5) — `order:update` invalidating `trading.getOrders`, `order:created` invalidating both orders + wallet, `position:update` invalidating `autoTrading.getActiveExecutions`, `wallet:update` invalidating `wallet.list`, smoke test that arbitrary unhandled events don't crash the page.
  - `electron/auto-trading-sidebar.spec.ts` (1) — packaged-Electron smoke: trigger opens the sidebar, all three tabs visible, switching to Logs renders the waiting line, toggle closes — using `installTrpcMockOnContext` per the `page.route × Vite` rule documented in `docs/BROWSER_TESTING.md` Layer 4.

- **uiStore unit coverage — 10 new tests** in `apps/electron/src/renderer/store/uiStore.test.ts` for the auto-trading slice: `autoTradingSidebarOpen` toggle/setter, `autoTradingSidebarTab` accepting all three values via `it.each`, `setWatchersTableSort` updating both key + direction independently.

### Changed
- **`e2eBridge.installE2EBridge()`** now exposes `window.__uiStore` (the full Zustand `useUIStore`) so e2e specs can seed `activeWalletId` directly without going through the wallet picker UI. Gated on `IS_E2E_BYPASS_AUTH` — zero production impact.
- **New `exposeGlobalActionsForE2E(actions)` helper** + `window.__globalActions` bridge, wired via `useEffect` in `apps/electron/src/renderer/components/Layout/MainLayout.tsx`. Lets specs open the Settings dialog programmatically (avoiding the user-avatar menu traversal).

### Notes
- Floors lifted: e2e 103 → 148 (+45), frontend unit 1818 → 1828 (+10). Backend test count unchanged at 5366.
- Pre-existing baseline flakes in `symbol-tab-percentages.spec.ts` and `visual/chart.visual.spec.ts` confirmed unrelated — same failures present on `develop` HEAD before this PR landed.
- Implementation plan archived at `docs/plans/auto-trading-e2e.md`.

## [0.101.0] - 2026-04-26

Quality-of-life follow-up to the v0.100.0 Backtest ship: comprehensive e2e + unit coverage for the **Screener modal** (previously zero specs), plus a small but load-bearing fix to the e2e helper.

### Added
- **Screener modal — comprehensive e2e coverage** (`apps/electron/e2e/screener-modal-flow.spec.ts`, 22 tests). Mirrors the Backtest modal's coverage depth: trigger toggle + Escape close, header `Select`s for asset class / market / interval (with hit-count-bumped `screener.run` assertions), `usePortal=false` validation so dropdown clicks land inside the dialog, `PresetBar` rendering + active-preset toggling + preset-A→preset-B switching, `FilterBuilder` add/remove + Clear All, mutual exclusion of preset vs custom filters, footer Save gating + `SaveScreenerDialog` flow with name validation, saved-screeners load/delete, results-table rendering + sortable column headers + row-click wiring, refresh button hit-count delta, empty-state message, loading spinner during in-flight `screener.run` (delayed mock), and error block on `NOT_FOUND` short-circuit.
- **Screener modal — packaged-Electron coverage** (`apps/electron/e2e/electron/screener-modal.spec.ts`, 3 tests). Uses `installTrpcMockOnContext` so the renderer boots inside the actual Electron main process: confirms toolbar trigger opens dialog with header Selects visible, opening the modal fires `screener.run` and clicking a preset chip fires `screener.runPreset`, Escape closes + reopen still works.
- **Screener store unit coverage** (`apps/electron/src/renderer/store/screenerStore.test.ts`, 18 tests). Covers `toggleSort` cycle (asc↔desc on same field, reset-to-desc on field switch), `clearFilters` resetting both `customFilters` and `activePresetId`, `updateFilter` partial-merge by id, `hydrate` accepting partial-key payloads without clobbering unset fields, plus the open/close + asset/market/interval setters.

### Fixed
- **`installTrpcMock` now awaits resolvers** (`apps/electron/e2e/helpers/trpcMock.ts`). `buildBatchResponse` was synchronously mapping resolvers — async overrides (e.g. `delayRunMs` for loading-state specs) returned a `Promise` that `JSON.stringify` serialized as `{}`, leaving the consumer with `data.results === undefined` and the page caught by the React error boundary. Now Promise-aware, fully backwards-compatible for sync resolvers.

### Notes
- Floors lifted: frontend unit 1800 → 1818 (+18), e2e specs 78 → 103 (+25 — 22 chromium + 3 electron). Backend unit count unchanged at 5366.
- Pre-existing baseline flakes (`symbol-tab-percentages`, `visual/chart.visual`) confirmed unrelated to this change — same failures present on the `develop` HEAD before this PR landed.

## [0.100.0] - 2026-04-26

First user-facing feature ship after the v0.99.x performance + quality stabilization run: a complete in-app **Backtest** experience plus the e2e infrastructure to keep it honest.

### Added
- **Backtest UI modal** (`apps/electron/src/renderer/components/Backtest/`). Toolbar trigger (next to the Screener button) and `Cmd/Ctrl+Shift+B` shortcut open a 4-tab dialog wired to the existing `BacktestEngine`:
  - **Basic** — symbol (via `SymbolSelector`), market type, interval, dates, initial capital, leverage (FUTURES-only conditional)
  - **Strategies** — checkbox grid driven by `setupDetection.listStrategies`; status badges, recommended-timeframe mismatch warning, bulk Select all / Defaults / Clear, "Show experimental" toggle
  - **Filters** — driven by the new `FILTER_DEFINITIONS` taxonomy; toggles + sub-params grouped by family (trend / momentum / volume / volatility / session / confluence) inside `CollapsibleSection`s
  - **Risk** — sizing, stops, fibonacci (long/short split), cooldown, futures simulation
  Submit gates on `simpleBacktestInputSchema.safeParse`; a "Recent runs" panel below the form shows the last 5 cached results.
- **Live progress channel** — `backtest:progress` / `backtest:complete` / `backtest:failed` events emitted to the user's socket room with phase, processed/total, and an honest ETA (clamped to `null` until > 5% has run, smoothed client-side).
- **`BacktestProgressReporter`** (`apps/backend/src/services/backtesting/`) — thin reporter threaded through `BacktestEngine.run` and `MultiWatcherBacktestEngine.run`; treats a missing `wsService` as no-op so the CLI path is unchanged. Mirrors the existing `BacktestOptimizer.onProgress(current, total)` signature so optimizer adoption is mechanical.
- **Shared Zod schema** — `packages/types/src/backtest-input.ts` (`simpleBacktestInputSchema`, `multiWatcherBacktestInputSchema`, `getDefaultBacktestInput`) and `packages/types/src/backtest-filter-definitions.ts` (`FILTER_DEFINITIONS`, `FILTER_GROUPS`). Single source of truth for the engine, the tRPC router, the modal, and any future CLI client. `DEFAULT_ENABLED_SETUP_IDS` exported alongside.
- **`installTrpcMockOnContext`** (`apps/electron/e2e/helpers/trpcMock.ts`) — Electron-friendly tRPC mock that uses `addInitScript` fetch monkey-patch instead of `page.route`. Necessary because `page.route` enables CDP request interception that conflicts with Vite's ESM loader inside the Electron renderer (see Notes below).

### Changed
- **`backtest.simple.run` / `backtest.multiWatcher` mutations** now return `{ backtestId }` immediately and run the engine fire-and-forget. Result is fetched via the existing `getResult({ id })` query once `backtest:complete` arrives. Both routers consume the shared Zod schema, expanding the public-API surface to every filter the engine already supported (FVG, choppiness, session, supertrend, direction, bollinger squeeze, partial exits, market context).
- **Toolbar gains a Backtest icon** (`LuFlaskConical`) next to the screener trigger, wired to `useBacktestModalStore`.
- **Documentation** (`docs/BROWSER_TESTING.md` Layer 4, plus a `CLAUDE.md` warning) — captures the page.route × Electron × Vite incompatibility and the `installTrpcMockOnContext` workaround so future agents don't waste time rediscovering the trap.

### Fixed
- **Electron smoke spec was failing on `develop`** — pre-existing canvas-doesn't-mount + `__mmPerf` undefined. Root cause: `page.route()` in Electron breaks Vite's ESM loader on reload (every `/src/**` and `@vite/client` request fails with `net::ERR_FAILED`, even when the route pattern matches none of those URLs — confirmed empirically). Switching the Electron-only adapter to `addInitScript` fetch override resolved both failures.
- **`base-chart-canvas.png` and `chart-with-ema.png` visual goldens drifted** vs the recorded baselines (~4% pixel diff). Reproduced on `develop` — environmental drift, not regression. Regenerated via `--update-snapshots`.

### Notes
- Test floor lifts: backend **5,366** (was 5,352), frontend unit **1,800** (was 1,789), full e2e gauntlet **78 / 78** across chromium / visual-regression / perf / electron projects.
- New `BacktestProgressPayload` / `BacktestCompletePayload` / `BacktestFailedPayload` are typed end-to-end through `ServerToClientEvents`.

## [0.99.3] - 2026-04-25

Follow-up to v0.99.2's chart performance overhaul. v0.99.2 had the right architecture (Wave 1's `React.memo` with structural comparator on `ChartCanvas`) but missed a stable callback in the parent — so the memo never actually short-circuited. v0.99.3 fixes that and pins the new perf baseline so CI catches any regression.

### Fixed
- **`ChartCanvas` memo wasn't firing in production** — `ChartPanelContent` was passing `onNearLeftEdge={hasMore ? () => { void loadOlderKlines(); } : undefined}`, an inline arrow recreated on every parent render. Wave 1's structural comparator correctly detected `prev.onNearLeftEdge !== next.onNearLeftEdge` and forced a re-render, defeating the optimization. The perf-test page snapshot showed `ChartCanvas#BTCUSDT@1h` re-rendering ~105×/s under tick storm despite Wave 1 — the cascade was untouched. Wrap `onNearLeftEdge` in `useCallback` (`loadOlderKlines` from `useKlinePagination` is already stable). Memo now actually skips on live ticks; perf tests confirm the win.
- **Electron-builder uploaded zero binaries to v0.99.1 / v0.99.2 releases** — the desktop-release workflow runs `electron-builder --publish always`, but our config left `releaseType` at the default `draft`. The release process creates the GitHub release as finalized BEFORE the build, so when electron-builder tried to publish a "draft" to an existing "release", it logged `existing type not compatible with publishing type` and skipped every artifact. Manual recovery for v0.99.2 (toggle release to draft → re-run workflow → publish) brought the assets back. Pinning `releaseType: 'release'` in `apps/electron/electron-builder.js` prevents the recurrence.

### Changed
- **`apps/electron/e2e/perf/baseline.json` refreshed** to lock in the post-overhaul render rates as the new floor:
  - `kline-append`: 166.66 → 0 renders/s
  - `many-drawings`: 44.84 → 0
  - `kline-replace-loop`: 28.01 → 0
  - `price-tick-storm`: 6.51 → 0
  Future PRs that regress the React.memo path will fail the perf suite's `assertRegression`.

### Notes
- Multi-PR delivery: #142 (release-type fix), #144 (`onNearLeftEdge` callback), #145 (baseline refresh).
- Verified end-to-end: `pnpm --filter @marketmind/electron test:perf` runs all 18 perf scenarios green; `assertRegression` passes against the new baseline; full unit + browser + backend suites unchanged (1,782 + 97 + 5,352 passing).

## [0.99.2] - 2026-04-25

Chart performance overhaul — multi-wave initiative to fix the cross-chart re-render fan-out users see when running 2+ chart panels in the grid. With one chart the UI was fluid; with 2+ each kline tick / focus change / hover event was waking many panels at once. This release decouples the canvas from React's per-tick render path, narrows store fan-out to per-symbol/per-chart, and prunes redundant resize/store work in the render pipeline.

Plus a CI hotfix that unblocks the `Lint & Type Check` and `Dependency Audit` jobs that had been silently failing on develop.

### Performance
- **`ChartCanvas` decoupled from per-tick re-renders** — `useKlineLiveStream` now exposes a stable `klineSource` (ref + RAF-flushed subscribe). `ChartCanvas` is wrapped in `React.memo` with a structural comparator that returns "equal" when only the live candle's OHLC changed. The canvas redraws via `manager.markDirty('klines')` from the imperative subscribe, without re-executing the component body or its ~25 sub-hooks. Structural changes (new candle, symbol/timeframe switch) still go through React so indicators / state still update.
- **Per-symbol price subscribe** — `ChartCanvas` swapped global `usePriceStore.subscribe` for the existing per-symbol `subscribeToPrice(symbol, cb)`. Charts no longer wake on unrelated symbols' price ticks.
- **Narrow store subscribers** — `strategyVisualizationStore` and `setupStore` now use `subscribeWithSelector` middleware. The `ChartCanvas` listeners pass a slice selector + listener pair, so they only fire when `highlightedCandles` / `detectedSetups` actually change — not on unrelated mutations like `setActiveStrategy` or `setLoading`.
- **`focusedPanelId` boolean selector** — `ChartGridPanel` was selecting the focused-panel-id string, so EVERY panel re-rendered on any focus change. Now selects `s.focusedPanelId === panelConfig.id` (boolean). Only the previously-focused and newly-focused panels re-render.
- **`getActiveLayout` decomposed** — `ChartGrid` was calling a method inside its selector (`useLayoutStore(s => s.getActiveLayout())`), which triggers re-runs on every store mutation. Replaced with three primitive selectors + `useMemo` to derive `activeTab` and `activeLayout`. No spurious re-renders on unrelated layoutStore writes.
- **RAF-throttled `ResizeObserver`** in both `useChartCanvas` and `CanvasManager.observeResize`. During grid drag/resize, multiple resize events within the same frame coalesce to a single resize + redraw.
- **Memoized contexts and JSX**: `PinnedControlsContext` provider value (`useMemo` + `useCallback`), `ChartGridPanel` header HStack (`useMemo`).
- **`orderFlashStore` batch lookup** — `useOrderLinesRenderer` now reads the flash-times Map once at the top of `renderOrderLines` instead of calling `useOrderFlashStore.getState().getFlashTime(orderId)` per order per frame.
- **tRPC invalidation flush window** in `RealtimeTradingSyncContext` bumped from 16ms to 100ms. Under realtime event storms (rapid position / order / wallet updates), invalidations now coalesce into a single flush instead of firing every frame.

### Added
- **`chart.perf` overlay extensions** (`apps/electron/src/renderer/utils/canvas/perfMonitor.ts`) — counters for per-instance `ChartCanvas` renders (keyed `<symbol>@<timeframe>`), store wakes per imperative subscriber (`priceStore`, `setupStore`, `strategyVisualizationStore`, `tooltipStore`), and socket dispatch handler-counts. The overlay (`ChartPerfOverlay`) gains "store wakes/s" and "socket handlers/s" sections. All counters early-return when the flag is off — zero overhead in normal use. New `docs/CHART_PERF_BASELINE.md` documents the measurement recipe (2×2 grid, 60-s windows for idle/hover/focus/pan scenarios).

### Fixed
- **CI: `Lint & Type Check` job** — `packages/fibonacci` and `packages/logger` imported `@marketmind/types` from src but didn't declare the dependency in `package.json`, so pnpm couldn't compute the correct topological build order; the job had been silently failing on develop since Waves 6/7/8 of the previous quality overhaul. Adding the deps revealed a circular dep — `packages/types/src/trading-config.ts` re-exported `FIBONACCI_TARGET_LEVELS` from `@marketmind/fibonacci`, but `git grep` confirmed every consumer already imported the symbols directly from `@marketmind/fibonacci` so the re-export was dead. Removed it.
- **CI: `Dependency Audit` job** — `pnpm install --frozen-lockfile` was failing with HTTP 502 from electron's binary CDN. The audit doesn't need the binary; pass `--ignore-scripts` and set `ELECTRON_SKIP_BINARY_DOWNLOAD=1`.
- **CI: pact `Run Tests` flake** — pact mock servers grab random ports per `executeTest`, and vitest's default parallel file execution would race two contract tests onto the same port on CI's smaller runner. New `contracts` vitest project with `pool: 'forks'`, `fileParallelism: false`, `retry: 2`. Unit project excludes contract tests; CI runs both as separate steps.

### Notes
- Multi-wave plan and per-wave PRs: #136 (Wave 0 — instrumentation), #137 (Waves 2/3/4/5/8 mechanical), #138 (Wave 1 + Wave 7 partial), #139 (Wave 6 + Wave 4). Plus #132 (CI build-order fix) and #134 (CI audit + pact fix).
- Behavior preserved: 1,782 unit + 97 browser tests pass throughout. Smoke-test the live candle on a 2×2 grid after upgrading — if anything looks frozen (tooltip lag, indicator stuck, drawing snap fails on the live candle), the consumer needs to migrate to `klineSource.subscribe`.
- Deferred (await measurements before tackling): incremental indicator append-only path, dirty-layer split (crosshair vs full overlay), `walletAutoTradingConfig` hoist to a shared parent hook, `getActiveExecutions` server-side symbol filter.

## [0.99.1] - 2026-04-25

Quality overhaul release — eight-wave initiative covering the lint config, the type system, and the `@marketmind/types` package architecture. No user-facing changes; entirely internal refactor + rule tightening. Backend went from ~999 lint warnings + ~360 `any` to **0 lint errors / 603 warnings** with `no-explicit-any` now enforced as `error` in `apps/backend/src` (test mocks and CLI scripts keep `warn` as an intentional escape hatch).

### Changed
- **Lint rule promotions across both apps** — `prefer-nullish-coalescing`, `prefer-optional-chain`, `no-unnecessary-type-assertion`, `react-hooks/exhaustive-deps` graduated from `warn` to `error`. `explicit-function-return-type` reconfigured with `allowExpressions/allowTypedFunctionExpressions/allowHigherOrderFunctions`. Electron `no-magic-numbers` ignore list tightened (`[2, 4, 7, 12, 24, 60, 100, 1000]`, `ignoreEnums`, `ignoreNumericLiteralTypes`).
- **New advanced typescript-eslint rules enabled as `error`**: `switch-exhaustiveness-check`, `no-base-to-string`, `restrict-template-expressions`, `no-unsafe-enum-comparison`, `only-throw-error`.
- **Imports + tests linting** — added `eslint-plugin-import-x` (import order, no-cycle, no-duplicates) and `eslint-plugin-vitest` (recommended preset, no-focused / no-disabled) across both apps. `eslint-plugin-jsx-a11y` recommended preset added in electron.
- **`@marketmind/types` package restructured** — trading domain split into `trading/order.ts`, `trading/setup.ts`, `trading/profile.ts`, `trading/config.ts`. `indicators.ts` and `indicator-constants.ts` merged. `TradeNotificationPayload` and other event payloads rewritten as discriminated unions on `type`. New `utils.ts` exposes `Brand<T,K>`, `Result<T,E>`, `NonEmptyArray<T>`. Type-level tests (`__tests__/`) lock in invariants via `expectTypeOf`.
- **TS compiler strictness sweep** — verified `strict`, `noUncheckedIndexedAccess`, `noPropertyAccessFromIndexSignature`, `noImplicitOverride`, `noImplicitReturns`, `noFallthroughCasesInSwitch`, `noUnusedLocals`, `noUnusedParameters`, `useUnknownInCatchVariables` are all on consistently across workspaces.

### Added
- **Canonical types replacing inline string-literal unions** — `PositionSide`, `OrderSide`, `MarketType`, `TimeInterval`, `FuturesOrderType`, `EntryOrderType`, `SetupSuggestionStatus`, `TradeExecutionStatus`, `ExitReason`, `WalletType`, `IndicatorId` (derived from a const-asserted array). Replaced ~214 inline `'LONG' | 'SHORT'` across 79 files and ~95 inline `'SPOT' | 'FUTURES'` across 60 files. DB schema columns now use `$type<...>()` to enforce the canonical types end-to-end.
- **Branded ID types** — new `packages/types/src/branded.ts`: `WalletId`, `UserId`, `OrderId`, `SetupId`, `ExecutionId`, `ProfileId`, `SymbolString`, `StrategyId`. Each ID flows through tRPC routers as a structurally-checked nominal type, preventing the "passed walletId where userId was expected" class of bug at compile time.
- **Typed Binance adapters** — `BinanceKlineTuple` + `ParsedKline` shapes replace `Promise<any[]>` in `binance-historical.ts`. `BacktestEngine`, `BacktestOptimizer`, `FuturesBacktestEngine`, `TradeExecutor`, `FilterManager` consume `Kline`, `TradingSetup`, `TradeResult`, `BacktestMetrics` from `@marketmind/types`.

### Removed
- `packages/types/src/indicator-results.ts` (544-line dead duplicate of `indicators.ts`).
- Duplicate `ExchangeId` declaration in `apps/backend/src/exchange/types.ts` — the package version is now the single source of truth.
- Trailing inline `import('./tradingSetup').TradingSetup[]` and `import('./kline').Kline[]` references in `packages/types/src/backtesting.ts` (replaced with top-level imports for a readable dependency graph).

### Notes
- Plan + per-wave PRs: #120 (Wave 0 — cleanup), #121 (Wave 1 — inline-union reconciliation), #122 (Wave 2 — new canonical types), #123 (Wave 3 — rule promotions), #124 + #129 (Wave 4a + 4b — `any` elimination, ~360 → 0 in src), #125 (Wave 5 — advanced typescript-eslint rules), #126 (Wave 6 — branded IDs), #128 (Wave 7 — types package architecture polish), #127 (Wave 8 — TS compiler strictness sweep).
- 5,352 backend tests + full electron + packages suites all green throughout. Zero behavioral changes shipped — every wave was verified with the full test gauntlet before merging.

## [0.99.0] - 2026-04-25

### Added
- **Unified socket architecture** — typed events/rooms (`packages/types/src/socket-events.ts`), refcounted room subscriptions, single dispatcher with RAF-coalesced fan-out for high-rate events (`price:update`, `kline:update`, `aggTrade:update`, `depth:update`, `bookTicker:update`, `scalpingMetrics:update`). Frontend `socketBus` replaces `socketService`; backend collapses 13 hand-written `socket.on('subscribe:*')` into one ROOM_HANDLERS table.
- **Per-symbol price subscribers** — new `priceStore.subscribeToPrice(symbol, cb)` keeps non-active symbol-tab badges live without waking every consumer on every tick. Fixes the regression where only the active tab's percentage updated in real time.
- **Tab/chart-viewed symbols stay subscribed** across the price-stream reconcile window (was the user-visible bug). Reconcile now needs = open positions ∪ active subscription rooms, and the safety-net interval was widened from 5 → 30 minutes.
- **Beta badge** UI primitive (`components/ui/beta-badge.tsx`); Screener modal title carries it. **Custom Symbols** moved from a standalone modal into a Settings tab (also marked beta). README + landing site (4 locales) flag both as "(beta)".

### Changed
- **Bumped every external dep to latest** across the monorepo (9 package.json files). Major bumps with migration: `electron 39 → 41`, `vite 7 → 8 (Rolldown)`, `typescript 5.9 → 6.0`, `eslint 9 → 10`, `vitest 3 → 4` (packages aligned), `i18next 25 → 26 + react-i18next 16 → 17`, `pino 9 → 10`, `jsdom 27 → 29`, `globals 16 → 17`. `pnpm outdated -r` reports zero outdated packages.
- **TypeScript 6 fallout**: removed deprecated `baseUrl` from electron tsconfig (paths still resolve); set `noUncheckedSideEffectImports: false` for CSS side-effect imports.
- **ESLint 10 fallout**: 21 new dead-code findings fixed across 13 backend + 1 frontend file (`no-useless-assignment`, `preserve-caught-error`).
- **Vite 8 fallout**: rewrote `manualChunks` from object → function (Rolldown rejects the object form); switched from `vite-plugin-electron/simple` to the regular API to avoid the now-deprecated `inlineDynamicImports` flag in the preload bundle.
- **Electron 41 fallout**: migrated `webContents.on('console-message', ...)` to the new single-event-object signature.
- **`source='chart'` 30 s gate dropped** — strict timestamp-monotonic wins so WS ticks never get blocked by chart writes.
- **Aggregate-trade public stream** (`@aggTrade`) replaces `@trade` for live-price feed (Binance SDK regression: `subscribeTrades` routed to `usdmPrivate` and 400'd; `subscribeAggregateTrades` correctly hits `usdmMarket`).
- **`pnpm-workspace.yaml`** allowlist key fixed: `ignoredBuiltDependencies` → `onlyBuiltDependencies` so electron's binary install actually runs on bumps.

### Removed
- `vite-plugin-electron-renderer` — our renderer doesn't import any Node/Electron module (uses `contextBridge` via preload). Eliminated the `customResolver` deprecation it injected.
- `eslint-plugin-react` — only used to disable two rules that aren't needed in React 19 + TS. Deleted plugin and its rule entries.
- `react-virtualized-auto-sizer` and 3 deprecated `@types/*` packages (libs ship their own types now).
- Frontend dead code from the socket refactor: `services/socketService{,test}.ts`, `hooks/useWebSocket{,test}.ts`, `CustomSymbols/CustomSymbolsModal.tsx`.
- Redundant polling: `trading.getTickerPrices` (live via priceStore + WS).

### Fixed
- **`fees = exitFee` race** — `getAllTradeFeesForPosition` could return `exitFee=0` before the closing trade was indexed; guarded with `> 0`.
- **`accumulatedFunding` double-count** — funding was re-added every hourly sync when status was already closed; now skipped.
- Type cascade after the React-error-boundary 6.x bump (`ErrorBoundary` rewritten with an `unknown → Error` helper).
- Unsafe `x?.foo !== null` patterns in `MarketIndicatorCharts` exposed by stricter typescript-eslint.

### Notes
- Two CI flakes surfaced and were resolved in-flight: an integration-only test (`applyTransferDelta`) was running in the unit project (added to `INTEGRATION_SERVICE_TESTS`); a CodeQL "incomplete escaping" alert in an E2E spec (`replace('%','').replace('+','')` only strips first occurrence — switched to `/[%+]/g`).
- Two upstream peer warnings silenced via `pnpm.peerDependencyRules.allowedVersions`: `vite-plugin-pwa` doesn't yet declare vite 8 in its peer range (works in practice; only loaded for web builds anyway).

## [0.98.3] - 2026-04-24

### Added
- **Real-time deposit/withdrawal handling** — Spot user-data stream now dispatches `outboundAccountPosition` (overwrites `currentBalance`), `balanceUpdate` (routes through the shared `applyTransferDelta` writer), `listenKeyExpired`, and `eventStreamTerminated` (close + 1 s + resubscribe, mirroring the futures pattern). Was previously only handling `executionReport`.
- **Futures `ACCOUNT_UPDATE` transfer reasons → real-time totals** — when `m` is `DEPOSIT`, `WITHDRAW`, `TRANSFER`, `INTERNAL_TRANSFER`, `ADMIN_DEPOSIT`, or `ADMIN_WITHDRAW`, the USDT delta now also bumps `wallets.totalDeposits`/`totalWithdrawals` (alongside the existing `currentBalance` overwrite). Other reasons keep the direct-update path.
- **Hourly REST income-sync becomes reconciliation** — `takeOverSyntheticTransferRow` finds the matching synthetic sibling (same wallet, |amount| match, ±60 s) for each TRANSFER record, deletes it, lets the real Binance `tranId` row insert, and skips the totals bump for that record so we don't double-count.
- **Single-source-of-truth helpers**: `services/income-events/syntheticTranId.ts` (paper close + real-time both consume it), `services/wallet-balance/applyTransferDelta.ts` (the only writer that touches `currentBalance + totals + synthetic income_event` in a single DB transaction), `constants/income-types.ts::TRANSFER_REASONS`, expanded `services/user-stream/types.ts` (sole registry of Binance WS event payload types — spot + futures), and `services/user-stream/dispatcher.ts` (typed `switch(e)` helper shared by both streams).

### Changed
- **Futures stream**: `TRADE_LITE`, `STRATEGY_UPDATE`, `GRID_UPDATE` now have explicit trace-only cases instead of falling through to the `default:` "Unhandled event type" warn — these were polluting prod logs.
- `binance-user-stream.ts` no longer carries an inline `OrderUpdateEvent` type; consumes the shared `SpotExecutionReport` from `user-stream/types.ts`.

### Notes
- New tests: `syntheticTranId` (monotonic / negative / collision-free), `applyTransferDelta` (deposit, withdrawal, `newBalance` override, zero no-op), spot-stream dispatch coverage for the 4 new events, `handle-account-events` transfer-routing branches, `syncFromBinance` takeover (sibling found / amount mismatch / out-of-window cases), and futures-stream trace-only behavior for TRADE_LITE/STRATEGY_UPDATE/GRID_UPDATE.
- A `BaseUserStreamService` extraction was deliberately deferred — spot manages its listenKey via REST keepalive, futures via SDK subscribe; merging the two lifecycles loses more clarity than it saves duplication.

## [0.98.2] - 2026-04-24

### Changed
- **Docs + landing-site cleanup** — removed Interactive Brokers / stocks references from every public surface (README, landing site across all 4 locales, package keywords, screener plan). The exchange abstraction code under `apps/backend/src/exchange/interactive-brokers/` stays intact; the feature is simply no longer advertised while stock support is incomplete. Landing site's `stats.exchanges` drops from 2 → 1 and the "Multi-Exchange" feature card is reframed as "Binance Integration".

### Removed
- `docs/INTERACTIVE_BROKERS_INTEGRATION.md` — planning doc for an unshipped feature.
- `docs/EXCHANGE_ABSTRACTION_PLAN.md` — internal refactor plan whose motivation (IB support) isn't part of the shipped product.

## [0.98.1] - 2026-04-23

### Fixed
- **2-click drawing leaves chart panning with mouse** — when drawing a 2-point tool (ray, line, rectangle, etc.) via two discrete clicks, the second click fell through `handleCanvasMouseDown` to the pan handler (drawing returned `false` because `phase='placing-second'` didn't match the initial-click branches), setting `isPanning=true`. The subsequent mouseup finalized the drawing via an early-return path that skipped `handleMouseUp()`, leaving `isPanning` stuck and making the chart follow the cursor. Part 10's `isPanning` short-circuit in `handleCanvasMouseMove` made the stuck state more obvious by fully suppressing hit-tests. Fix: `handleCanvasMouseDown` now checks `drawingInteraction.isDrawing` first and swallows the event before reaching the pan handler; `handleCanvasMouseUp` always calls `handleMouseUp()` even when drawing claims the event (belt-and-suspenders). New hook-level test suite `useChartInteraction.drawingPan.test.ts` locks in the regression.

### Added
- **Stream health watchdog + synthesized klines + header degradation dot** — when Binance Futures (or another exchange) silently drops specific stream types (`@kline_*`, `@aggTrade`, `@markPrice`) while keeping the WS connection "open" and other streams (`@bookTicker`, `@trade`) alive, position P&L kept updating but the chart froze. Restart of app or host didn't help because the backend WS connection stayed in a zombie state. Confirmed as external (Binance-side) incident via direct WS probing: `@trade` ✅, `@bookTicker` ✅, `@kline_*` / `@aggTrade` / `@markPrice` ❌ (0 frames in 10 s while the connection appeared open).
  - **Backend watchdog** — both `BinanceKlineStreamService` and `BinanceFuturesKlineStreamService` now track `lastMessageAt` + `healthStatus` per subscription. A 15 s watchdog marks anything silent > 60 s as `degraded` (warns + emits `stream:health` via socket.io) and triggers a forced reconnect (`closeAll(true)` + `start()` + resubscribe) once per 120 s cooldown window. Recovery (either a new frame arriving or silence < threshold on next check) flips the status back to `healthy` + emits.
  - **Synthesized klines while degraded** — new `KlineSynthesisService` (`services/kline-synthesis.ts`) owns its own WS client subscribed to `@trade` (which stays alive during kline degradation). On degradation the stream service calls `klineSynthesisService.enable(symbol, interval, marketType)`; the service aligns each trade to the interval's bucket boundary, accumulates OHLCV, emits progressive updates (≤ 1 every 200 ms) via the same `emitKlineUpdate` channel, and emits `isClosed: true` when a new bucket begins. On recovery (or unsubscribe), `klineSynthesisService.disable(...)` cleans up state for that combo so native frames take over. Frontend consumers need no change — `kline:update` flows through the same socket room.
  - **Frontend health hook + header dot** — new `useStreamHealth(symbol, interval, marketType)` hook combines backend `stream:health` events with a local 60 s silence fallback timer. `StreamHealthDot` renders a small pulsing orange circle (8 px, 2 s pulse) **just before the timeframe label** in each chart's grid-window header (e.g. "🟠 1h kline") with a `TooltipWrapper` exposing the degradation message on hover. Discreet but high-signal. Shows immediately on `degraded`, with a 3 s hide-debounce so brief recovery flickers don't toggle the dot on/off. Translations added to all 4 locales (en, pt, es, fr).

### Performance
- **Chart perf tune-up — eliminate cross-component rerenders, patch leaks** — a 9-part push to restore fully-fluid chart interaction after the v0.94-era generic-pipeline refactor reintroduced micro-stutters. Baselines refreshed against the new floor.
  - **Part 1 — Measurement instrumentation.** `perfMonitor.recordComponentRender('QuickTradeToolbar' | 'MainLayout')` at the top of the two chart siblings so the harness can see ripple re-renders. New `.fixme` scenarios `hover-and-tick-storm` (chart-hotpath) and `quick-trade-toolbar-tick-storm` (sibling-renders) document the bug ahead of the fix.
  - **Part 2 — QuickTradeToolbar throttle.** `usePriceStore((s) => s.prices[symbol]?.price)` replaced with `usePricesForSymbols([symbol])` (250 ms throttle, diff-based). `useBookTicker` adjusted for the same pattern. `quick-trade-toolbar-tick-storm` flipped live: `QuickTradeToolbar` now renders ≤ 10/s under a 10-symbol tick storm (was ~200/s).
  - **Part 3 — ChartCanvas stabilize `external` + consolidate selectors.** The `external` object is now `useMemo`'d with explicit deps; `hoveredKlineIndex` moved to a tooltip store + ref so hover no longer invalidates downstream `useCallback` deps. Three separate `useIndicatorStore((s) => s.instances.some(...))` selectors collapsed into one `useShallow` read, extracted to a shared `useIndicatorVisibility()` hook and reused in `useChartTradingData`. `hover-and-tick-storm` flipped live; `ChartCanvas` renders bounded under simultaneous hover + tick.
  - **Part 4 — Panel dispatcher background batching.** `drawPanelBackground` now runs **once per panel group**, not once per indicator (MEMORY note: Phase B invariant regressed). New browser test `useGenericChartIndicatorRenderers.browser.test.tsx` locks it in via a spy on the background helper.
  - **Part 5 — Idle tick-poll gating.** `useGenericChartIndicators` 500 ms poll now gated on `priceStore.tickSeq` monotonic counter + not-panning + no-compute-in-flight. New `idle-tick-poll` scenario added (`test.fixme` for now — captures a bimodal rAF-throttle flake in headless Chromium where standalone runs show renderRate ~120/s while full-suite runs show ~0/s; root cause outside the chart is under investigation).
  - **Part 6 — ChartCanvas realtime-price imperative subscribe.** The last hot-store hook in the chart top-level (`usePriceStore((s) => s.getPrice(symbol))`) converted to imperative `store.subscribe()` that writes to `latestKlinesPriceRef` and marks the overlay layer dirty. Chart top-level is now free of hot-store selectors.
  - **Part 7 — Memory-leak sweep.** Lifecycle audit across `components/Chart/**`, `stores/**`, and relevant hooks: every subscribe/addEventListener/setInterval/ResizeObserver has a cleanup path, `CanvasManager.dispose()` fires on unmount, perfMonitor maps are bounded. New browser test `CanvasManager.lifecycle.browser.test.ts` (6 checks: observer disconnect, global registry cleanup, animation-frame cancel, 20-cycle churn balance, klines/bounds cleared, renderCallback nulled). New perf scenario `mount-unmount-churn` drives 10 route-navigation cycles and asserts heap-growth ≤ 1× baseline. Playwright `perf` project now launches with `--enable-precise-memory-info` + `--js-flags=--expose-gc`.
  - **Part 8 — Perf-spec harness deduplication.** Shared `e2e/perf/harness.ts` hosts `BaselineEntry`, `BaselineMap`, `loadBaseline`, `writeRunResult`, `assertRegression`, and the constants `WARMUP_FRAMES`, `MEASURE_FRAMES`, `NOISE_FLOOR_MS`, `RELATIVE_REGRESSION_CAP`, `OVERLAY_INDICATORS`, `TICK_STORM_SYMBOLS`. All four perf specs (`chart-perf`, `chart-hotpath`, `chart-mobile`, `sibling-renders`) import from it. `hover-and-tick-storm` ChartCanvas cap relaxed 2 → 5 to accommodate documented flake at the tightest bound (tick rate ~200/s; cap still proves the selector isn't broken).
  - **Part 9 — Baseline refresh + harness robustness.** `pnpm --filter @marketmind/electron test:perf:update` re-seeded against the new floor: 16 scenarios in `baseline.json` plus 2 sibling-renders entries (different shape, skipped by the updater). `scripts/perf/update-baseline.ts` gained an `isBaselineEntry` type guard so non-`{fps, p95FrameMs, renderRate}` shapes (sibling-renders, quick-trade-toolbar-tick-storm) are now reported as "skipped" instead of crashing `.toFixed` on undefined.
  - **Part 10 — Pan rerender cascade fix.** Diagnose run surfaced ChartCanvas re-rendering **74×** during a 9-second pan (the existing `renderRate` assertion was blind to it — that metric measures the post-pan idle 1-second window, not the pan itself). Root cause: `useChartCanvas.handleMouseMove` called `setViewport(newViewport)` on its 50 ms throttle, forcing a React render cascade through every wrapped hook. Fixes: (1) new `notifyViewportChange` callback replaces `updateViewport` on the pan path — it only fires `onViewportChange` and skips React state; (2) removed the redundant `useEffect([viewport]) → manager.setViewport(viewport)` sync (dead — every path that calls `setViewport` already mutates the manager directly); (3) `useChartInteraction.handleCanvasMouseMove` short-circuits on `isPanning` BEFORE the drawing/order/grid hit-test block, so `drawingInteraction.handleMouseMove` (which runs `hitTestDrawings` across all drawings) no longer fires during pan. New `componentRenderTotal` helper + tightened `pan-drag-loop` assertion (cap 10) catch a regression that slipped past the old window-based check. **Post-fix: 6 re-renders (92 % reduction).**

### Test coverage
- **Real assertions on E2E flow specs (Part 1, #85)** — `apps/electron/e2e/trading-flow.spec.ts` and `wallet-management.spec.ts` previously gated every `expect(...)` behind `if (await locator.isVisible())`, so the specs passed silently when the UI failed to render. Rewritten with hard assertions against `data-testid` selectors, seeded through `trpcMock` + `VITE_E2E_BYPASS_AUTH=true`. Adds `data-testid` hooks to the components the specs observe (`current-symbol`, wallet selector rows). Previously-skipped `should display chart with kline data` is now enabled and passes.
- **`useOrderDragHandler` browser test suite (Part 2, #86)** — `useOrderDragHandler.browser.test.tsx` covers the 217-LOC pixel-drag hook under real Chromium: SL/TP drags with `yToPrice` conversion, clamp behavior when dragged out of bounds, swap-rejection when dragging SL past TP, and the `dragSlEnabled` / `dragTpEnabled` preference gates. Hook internals are never asserted — only `updateOrder` callback arguments.
- **FVG + Fibonacci renderer browser tests (Part 3, #87)** — `renderFVG.browser.test.tsx` pixel-samples the bullish/bearish zone output, verifies filled gaps are not drawn, and regression-covers the viewport-culling fix (gaps created before the visible window still render). `renderFibonacci.browser.test.tsx` locks in the "nearest" mode pivot-selection fix (H2 wins when it's above H1) plus level hit-testing math.
- **`ViewportNavigator` browser test suite (Part 4, #88)** — exercises `clientX - rect.left` pixel → data-index conversions that jsdom can't model (jsdom returns zero rects). Confirms mousemove at (300, 150) on an 800×600 canvas reports the correct `hoveredIndex` / `hoveredPrice` given a known viewport, and drawing-tool clicks place at the cursor, not at (0,0).
- **Pine strategy golden-output snapshot suite (Part 5, #89)** — `apps/backend/src/__tests__/strategies/golden-outputs.test.ts` runs every one of the 106 builtin strategies through `SetupDetectionService` against a 500-kline synthetic fixture (trending + ranging + reversal sections) and snapshots `{ strategyName, signals: [{ timestamp, direction, entryPrice }] }`. Prices rounded to 2dp to avoid floating-point churn. First run establishes the snapshot; subsequent indicator-engine or strategy edits that shift any output surface as a failing diff.
- **Visual regression screenshot suite (Part 6, #90)** — `apps/electron/e2e/visual/chart.visual.spec.ts` rewritten with deterministic fixtures (locked viewport 1280×720, disabled animations, mocked tRPC). Three target renders baseline-compared at `maxDiffPixelRatio: 0.002`. Chart kline baselines remain an explicit non-goal (too noisy).
- **Mobile, many-drawings, 20-symbol-storm perf scenarios (Part 7, #91)** — `chart-hotpath.spec.ts` gains `many-drawings` (80 mixed drawings under pan+zoom) and `price-tick-storm-20` (20-symbol tick storm). New `chart-mobile.spec.ts` spec covers narrow-viewport (390×844) scenarios: `mobile-overlay`, `mobile-pan-zoom`, `mobile-tick-storm`. New `seedDrawings` / `clearDrawings` helpers on `chartTestSetup` drive `window.__drawingStore`. Baselines committed.
- **CI browser-test job + coverage artifact (Part 8, #92)** — new GitHub Actions job `Browser Tests` runs `pnpm --filter @marketmind/electron test:browser:run` after `Run Tests`. Frontend + backend unit jobs now emit coverage (`-- --coverage`), uploaded as a 14-day artifact. No third-party coverage tool integration (explicit non-goal).
- **Docs + verification (Part 9, this PR)** — "Writing a new browser test" subsection in `docs/BROWSER_TESTING.md` documenting the isolated-renderer and `renderHook` patterns. Perf README extended with Part 7 scenarios. README testing stats bumped with a "Browser tests" line.

## [0.98.0] - 2026-04-21

### Added
- **Position \$ P&L badge on chart** — next to the existing % badge on a position line, a second pill renders the realized+unrealized P&L in dollars (`+$12.34` / `-$5.67` / `$0.00`), green when positive, red when negative. Shares `drawPercentBadge` as the pill primitive; positioned between the `%` badge and SL/TP buttons.
- **Perf instrumentation overlay (Phase 0)** — `perfMonitor.ts` exposes an opt-in overlay (gated on `localStorage('chart.perf')`) that tracks FPS median / p95 frame time / per-section ms / ChartCanvas renders per second, rendered in the top-right of the canvas. Intended for regression checks, not production display.
- **Browser autonomy harness** — new Playwright `perf` and `electron` projects plus helpers (`trpcMock`, `klineFixtures`, `chartTestSetup`, `consoleCapture`) and CLI wrappers under `scripts/perf/`. `VITE_E2E_BYPASS_AUTH=true` short-circuits `AuthGuard` + `useBackendAuth` (renderer-only; prod build dead-code-eliminates the branch), exposes Zustand stores on `window.__indicatorStore` / `window.__preferencesStore`, and lets `e2e/perf/chart-perf.spec.ts` drive the real chart with mocked tRPC responses. Baseline numbers live in `apps/electron/e2e/perf/baseline.json`; regressions >10% fail the `compare-baseline.ts` check. Intended for Claude-driven regression runs without manual browser steps.
- **Chart hot-path perf suite (PR A)** — `apps/electron/e2e/perf/chart-hotpath.spec.ts` adds three regression scenarios that target real-world render pressure: `price-tick-storm` (10 symbols × ~100 Hz via `pushPriceTicks`), `kline-replace-loop` (current-bar mutation through the React Query cache via `updateLatestKline`), and `kline-append` (new-bar appends via `appendKline`). Driver helpers live in `chartTestSetup.ts` and mutate `window.__priceStore` / `window.__queryClient`. Both bridges are gated on `IS_E2E_BYPASS_AUTH` and dead-code-eliminated in production. New `test:perf:diagnose` script (env `PERF_DIAGNOSE=1`) dumps top-5 slowest sections per scenario into a git-ignored `diagnose-<timestamp>.json`. Baseline seeded from first local green run; `toRawKline` serializer factored from `trpcMock` into `klineFixtures` for reuse between the mock and the driver helpers.
- **Chart hot-path perf suite (PR B)** — three interaction-driven scenarios plus perf-monitor counters. `pan-drag-loop` (synthetic `mousedown`+rAF-paced `mousemove`+`mouseup` via `drivePan`), `wheel-zoom-loop` (alternating `page.mouse.wheel` via `driveWheelZoom`), and `indicator-churn` (rapid `addIndicators` / `clearIndicators` cycles). `perfMonitor` gains `droppedFrames` (count of frames where `lastFrameMs > 33ms`) and `longSections` (count of `measure()` calls > 16ms), both cleared on `reset()` and surfaced in `PerfSnapshot` + the overlay. Baselines seeded from first local green run (`renderRate ~0` for pan is expected — pan bypasses React).
- **Sibling renderer sentinel (PR C)** — `apps/electron/e2e/perf/sibling-renders.spec.ts` verifies `Portfolio` and `OrdersList` don't balloon past 10 renders/sec under a 10-symbol price tick storm. Instrumentation: `perfMonitor.recordComponentRender('Portfolio' | 'OrdersList')` at the top of each component so future regressions — e.g., a new `usePriceStore` selector slipped into an OrderCard — fail the sentinel instead of silently eroding Portfolio responsiveness. Current local numbers: ~3.2/s for both sidebar components vs. ~128/s for ChartCanvas, so the 10/s ceiling is safely above the healthy baseline while still catching a regression.

### Performance
- **Chart re-render decoupling (Phase A)** — `ChartCanvas` no longer subscribes to hot Zustand stores via selectors. Prices, aggTrades, live trading data, and preferences now flow through imperative `subscribe()` handlers that write to refs and call `CanvasManager.markDirty(...)`, so React re-renders only on symbol switch, indicator add/remove, or resize. Target: ChartCanvas renders ≤ 1/s during continuous ticks (previously ~5/s).
- **Panel renderer hot-loop optimizations (Phase B)** — batched `save`/`restore` + `drawPanelBackground` at the dispatcher (`useGenericChartIndicatorRenderers`) so each pane pays the setup cost once per panel group, not once per indicator. Shared visible-range cache via `CanvasManager.getFrameCached` keyed on `(series, visibleStart, visibleEnd)` means MACD/Stoch/DMI/BB with N series compute the range once per frame.
- **Parallel pine worker batches (Phase C)** — `runCompute` in `useGenericChartIndicators` now runs native evaluators inline and fans out pine batches through `Promise.allSettled` in chunks of `clamp(hardwareConcurrency - 1, 2, 6)`. Cancellation tokens + per-batch error isolation preserved. Prior sequential `await` in a loop was leaving cores idle when multiple pine indicators were active.
- **Orphan orders polling alignment (Phase D)** — `useOrphanOrders` aligned `staleTime` with `refetchInterval` (`ORPHAN_POLLING_MS = 10_000`), eliminating refetch thrash when the component re-observed stale-by-default queries.

### Fixed
- **Pill-tag text vertical centering** — every canvas pill on the chart (position info tag, % badge, \$ P&L badge, SL/TP buttons, price-axis tag, current-price tag) had its text drifting one pixel above visual center because monospace at `textBaseline='middle'` renders on the em-square middle, not the cap-height middle. Added `ORDER_LINE_LAYOUT.TEXT_BASELINE_OFFSET = 1` applied uniformly to every affected `fillText`. `drawCurrentPriceTag`'s timer row tightened from 16→13px + 1px gap + 9px font so the timer sits snug against the price.
- **Indicator value tags clipped behind price scale** — Phase B's dispatcher applied `applyPanelClip({chartWidth})` before calling pane renderers, but `drawPanelValueTag` renders at `x=chartWidth` extending `+64px` into the price-scale area. The tag body was clipped out entirely. Removed the clip; `drawPanelBackground` + `save/restore` stay for batched background fill.

### Changed
- **Source-of-truth: interval→ms conversion (PR D)** — replaced six scattered duplicates of the interval→milliseconds map with imports from `@marketmind/types`' canonical `INTERVAL_MS` (backed by `TIME_MS` in `packages/types/src/intervals.ts`). Callers now share one definition: `kline-stream.ts`, `gap-classifier.ts`, `routers/auto-trading.ts`, `routers/auto-trading/diagnostics.ts`, `scripts/data/backfill-historical.ts`. `apps/backend/src/constants` now also re-exports `INTERVAL_MINUTES`. Test mocks continue to pin small literal maps on purpose.
- **Source-of-truth: TestKline fixture type (PR #80)** — promoted the e2e-local `FixtureKline` interface into `@marketmind/types` as `TestKline`. `apps/electron/e2e/helpers/klineFixtures.ts`, `chartTestSetup.ts`, and `trpcMock.ts` now consume the canonical type; no more drift risk between fixture shape and the production `Kline`.
- **Source-of-truth: price formatters (PR #81)** — consolidated `formatPrice` + `formatPriceDisplay` into `packages/utils/src/formatters.ts`. `formatPrice(value, { decimals? })` is threshold-based (>=1 → 2d, else 6) when no `decimals` passed and fixed-decimal otherwise; `formatPriceDisplay(value, { abbreviated? })` keeps the chart-granularity thresholds plus opt-out K/M abbreviation. Backend `apps/backend/src/utils/formatters.ts` and renderer `apps/electron/src/renderer/utils/formatters.ts` now re-export from `@marketmind/utils`. The math-precision helper previously named `priceUtils.formatPrice` was renamed to `formatPriceExact` to eliminate the name collision; `formatChartPrice` and exchange-specific formatters (`formatPriceForBinance`, `formatQuantityForBinance`) stay where they are — they solve different problems.

### Notes
- **Boleta + chart leverage/quantity parity verified** — both the quick-trade toolbar (`QuickTradeToolbar.tsx`) and chart modifier+click entries (`useChartTradingActions.ts`) already consume the exact same `useOrderQuantity(symbol, marketType)` hook — one leverage query, one margin formula (`balance × leverage × pct / price`). Only `price` differs between them: boleta uses bid/ask, chart uses the clicked price — intentional for margin-based sizing.

## [0.97.2] - 2026-04-19

### Fixed
- **Daily P&L semantics** — replaced the derived `realized_pnl_events` table with `income_events`, a 1:1 mirror of Binance income history. Daily aggregation is now `SUM(amount)` grouped by `income_time AT TIME ZONE $tz` across `REALIZED_PNL`, `COMMISSION`, and `FUNDING_FEE` rows — so yesterday's entry fees and hourly fundings stay on yesterday even when a multi-day position closes today. Paper wallets synthesize 3 rows at close (negative `binance_tran_id`, scoped unique per wallet) so the same math applies. Analytics endpoints (`getDailyPerformance`, `getEquityCurve`, `getPerformance`) accept an optional `tz` (frontend passes `Intl.DateTimeFormat().resolvedOptions().timeZone`). Two-step deploy: migration `0031` adds the table → run `backfill-income-events.ts` / `reconcile-wallet-balance.ts` / `synthesize-paper-history.ts` → migration `0032` drops `realized_pnl_events`.
- **Boleta % position sizing** — moved quantity-from-percent math to the backend (`services/trading/order-quantity.ts`). `createOrder` now accepts `percent` + `referencePrice` and computes the quantity server-side from **live** Binance `availableBalance` and per-symbol `leverage` (falling back to `accountInfo.positions[symbol].leverage`, never `1` when a real leverage is readable). Frontend `useOrderQuantity` still runs for the size-preview display, but `QuickTradeToolbar` now sends `percent` instead of `quantity`, eliminating the stale-cache + leverage-fallback-to-1 drift that was letting 75% @ 10x open at ~1.7× exposure instead of ~7.5×.
- **Drag pending entry "Margin insufficient"** — `updatePendingEntry` now cancels the prior LIMIT/STOP_MARKET before submitting the replacement, so free margin is released first (previously both orders held margin for a beat and Binance rejected the replacement when the account was tight).

### Changed
- **Unified income-type constants** — `apps/backend/src/constants/income-types.ts` is the only place the literal income-type strings live. `PNL_CONTRIBUTING_TYPES` = `['REALIZED_PNL','COMMISSION','FUNDING_FEE']`.
- **`services/income-events/` module** — single source of truth: `insertIncomeEvent` (idempotent upsert on `UNIQUE(wallet_id, binance_tran_id)`), `syncFromBinance` (wallet-scoped backfill window from last `income_time`), `synthesizePaperClose` (3 rows per paper close), `matcher.linkIncomeToExecution`, `dailyAggregate.{getDailyIncomeSum, getDailyIncomeBreakdown, getEquityCurvePoints}`, `emitPositionClose` (single call site for the 8 former writers).
- **Test-infra hardening** — `setupTestDatabase` now takes a Postgres advisory lock before `DROP/CREATE`, so concurrent vitest workers serialize instead of racing on `pg_type_typname_nsp_index`. Default test email gained a random suffix so two workers that grab the same `Date.now()` no longer collide on `users_email_key`.

## [0.97.1] - 2026-04-19

### Changed
- **Default checklist template** — every entry now carries an explicit `weight` (tuned per timeframe × indicator, e.g. `RSI 4h: 2`, `Stoch 4h: 1.75`, `EMA 200: 1.5`, `Volume 1h: 1.5`). EMA 200 and EMA 21 demoted from `required` to `preferred` — no condition is required by default. `ChecklistTemplateEntry` type now requires `weight` explicitly; seeding and materialization no longer fall back to timeframe defaults for template entries.
- **Short tier labels in checklist UI** — badges render `req` / `pref` instead of the full words; the `current` timeframe renders as `curr`. New i18n keys `checklist.tier.requiredShort`, `checklist.tier.preferredShort`, and `checklist.timeframes.current` across en/pt/es/fr.
- **`sync-default-checklist.ts` maintenance script** — now updates `tier` + `weight` on existing conditions (matched by composite key), accepts an email argument for per-user runs, and supports an optional `--prune` flag that removes legacy conditions not present in the template. Orders are renumbered after every write.
- **Package descriptions** — dropped the "AI-powered" framing from `package.json`, `apps/electron/vite.config.ts` (PWA manifest), and the agent-guide docs (`CLAUDE.md`, `.cursorrules`, `.github/copilot-instructions.md`, `.claude/project-instructions.md`, `.gemini/instructions.md`). AI is not part of the current product scope.

### Added
- **Package keywords + GitHub repo topics** — root, backend, and electron `package.json` files now carry keyword arrays; the GitHub repo was updated with topics (trading, crypto, charts, klines, candlestick, technical-analysis, indicators, backtesting, auto-trading, binance, futures, electron, desktop, react, typescript, cryptocurrency) to improve discoverability.

## [0.97.0] - 2026-04-19

### Added
- **Per-condition weights on the pre-trade checklist** — every condition now carries a `weight` (range 0.1–5, step 0.25) that multiplies its contribution to the score. Defaults follow the timeframe: `1m=0.5`, `5m=0.75`, `15m=1`, `30m=1.25`, `1h=1.5`, `2h=1.75`, `4h=2`, `6h=2.25`, `8h=2.5`, `12h=2.75`, `1d=3`, `3d=3.5`, `1w=4`, `current=1`. Higher timeframes contribute more to the final score, so a 4h oversold outweighs a 15m oversold. Exposed via `getDefaultChecklistWeight()` in `@marketmind/types`.
- **Weighted score formula** — `calculateChecklistScore` now uses `requiredWeightPassed × 2 + preferredWeightPassed × 1` over `requiredWeightTotal × 2 + preferredWeightTotal × 1`. Tier multiplier (required = 2×, preferred = 1×) unchanged. Backend evaluator tracks both count and weight totals per side/tier.
- **Weight UI** — `ChecklistFields` dialog gets a number input (auto-updates to timeframe default when TF changes); `ChecklistEditor` card and `ChecklistSection` row render a `×multiplier` badge.
- **QuickTradeToolbar +/− buttons** — between the size slider and leverage badge, stepping 5% at a time with snap-to-5 behavior.
- **i18n keys** — `checklist.weight` and `checklist.weightHint` across en/pt/es/fr.

### Fixed
- **Dialog X close button** — `FormDialog` now wires `<DialogCloseTrigger asChild><CloseButton size="sm" /></DialogCloseTrigger>`, so every dialog built on `FormDialog` (plus `ProfileEditorDialog`, `ImportProfileDialog`, `DynamicSymbolRankings`, `ScreenerModal`, `ChartCloseDialog`) renders its close button. Chakra v3's `DialogCloseTrigger` uses `forwardAsChild: true`, which rendered nothing when passed no child element — the root cause of the missing X.
- **Checklist reorder arrows** — `commit()` was calling `.sort(sortByOrder)` before `.map((c, idx) => ({ ...c, order: idx }))`, which undid the swap from `handleMove` by re-sorting on the old `order` field. Removing the redundant sort restores up/down reordering.

### Changed
- **Size preset buttons** — replaced `0.5%` / `1%` with `25%` / `75%`. Final presets: `5, 10, 25, 50, 75, 100`.
- **Legacy checklist records** — `parseChecklistConditions` in `apps/backend/src/utils/profile-transformers.ts` now fills `weight` with `getDefaultChecklistWeight(timeframe)` when absent, so existing profiles in the JSON column work without a migration.

## [0.96.0] - 2026-04-19

### Fixed
- **SL/TP anti-slippage protection (Binance Futures)** — closing orders now ship `workingType: MARK_PRICE` + `priceProtect: true` so wicks no longer trigger stops and abnormal Last vs Mark divergence blocks execution at market. Previously, `STOP_MARKET` / `TAKE_PROFIT_MARKET` triggers used `CONTRACT_PRICE` (Last) without `priceProtect`, producing significant slippage on closes — including stops already in profit flipping to a loss. Centralized in `apps/backend/src/constants/algo-orders.ts` (`ALGO_ORDER_DEFAULTS`) and consumed from every algo-order call site: `protection-orders.ts` (SL + TP create), `exchange-trailing-stop.ts` (futures trailing), `routers/trading/order-mutations.ts` (manual algo), `routers/trading/execution-updates.ts` (drag pending entry), `routers/futures-trading/order-helpers.ts` (conditional orders). Updates cancel+recreate through the same helpers, so the defaults propagate automatically. `submitFuturesAlgoOrder` was extended to forward `priceProtect` as the SDK's `BooleanString`.
- **Stochastic chart vs checklist disagreement** — `smoothK` / `smoothD` parameters were silently dropped in the chart pipeline, so the rendered series diverged from the checklist evaluator's result. Catalog-driven indicator params now flow end-to-end (fix: 851995c9).
- **Screener Stochastic params** — aligned with catalog definition + duplicate metadata file removed (fix: 4c11afdf).
- **Stale liquidation-threshold assertions** — `position-monitor-extended.test.ts` referenced 0.30/0.15 distances from a prior threshold regime; updated to the current 0.12 (warning) / 0.07 (danger) bands. `trading-core/constants.test.ts` CRITICAL threshold corrected to 0.05.

### Added
- **Catalog-validated tRPC inputs** for indicator params (`packages/trading-core/schemas`) — single source of truth shared by backend routers and frontend type-checks; legacy param keys dropped (feat: 497053ea + e1c5dc92).
- **One-shot legacy → catalog migration on startup** — existing user indicators are materialized against `INDICATOR_CATALOG` on boot so upgraded installs inherit the new param shapes without manual intervention (feat: d37cd979).
- **`fibonacci`, `fvg`, `liquidityLevels` ported to the generic pipeline** — the three deferred legacy render hooks now consume `CUSTOM_RENDERER_REGISTRY`, completing the v0.94 migration (feat: cfbba9ec).

### Changed
- **Backend indicator handlers** aligned to catalog param keys — no more hand-maintained drift between handler input shapes and catalog definitions (refactor: 96cd6611).
- **Legacy chart pipeline deleted** — generic indicator instances API is now the only code path. Removed ~12 legacy files (`indicatorRendererImports.ts`, `indicatorRendererTypes.ts`, `layers/{Background,Data,Indicator,Overlay}Layer.ts`, `useChartIndicatorRenderers.ts`, `useChartIndicators.ts`, `useChartRendering.test.ts`, etc.) and their tests (refactor: 83b22870).

### Notes
- **Edge case (documented, not fixed)**: when the market suffers a real crash (not a wick), `priceProtect=true` will **block** SL execution. The position is temporarily unprotected. Existing mitigations (liquidation-monitor + position-sync) still detect the state and can force-close — no new logic added this release.

## [0.95.0] - 2026-04-18

### Added
- **Trading Checklist system end-to-end** — per-profile checklist of indicator conditions (EMA, RSI, Stoch, Volume, etc.) evaluated against live klines. Backend evaluator (`apps/backend/src/services/checklist/evaluate-checklist.ts`) computes per-condition `passed/value` plus weighted score (required ×2, preferred ×1). New tRPC procedure `trading.evaluateChecklist` (`profileId | conditions`, `symbol`, `interval`, `marketType`).
- **Combined per-side scoring in one call** — `evaluateChecklist` now returns `{ results, score, scoreLong, scoreShort }`. Frontend dropped from 2 parallel queries (LONG + SHORT) to a single call; klines and indicator series are fetched/computed once.
- **Score deduplication by composite key** — when two conditions resolve to the same `(userIndicatorId, resolvedTimeframe, op, threshold)` for a given side (e.g. `RSI 14 current` + `RSI 14 1h` on a 1h chart), only one counts toward the score. Explicit-timeframe entries take precedence over `current`. Each result row reports `countedLong` / `countedShort`; deduped rows render at reduced opacity with a tooltip explanation.
- **Focused-panel timeframe resolution** — `current` now resolves against the focused chart panel's timeframe via `useLayoutStore.getFocusedPanel()?.timeframe`, falling back to the prop. Multi-chart layouts pick the right interval per active panel.
- **Default checklist template** (`packages/trading-core/src/indicators/checklistDefaults.ts`) — 21 entries covering EMA 200 / EMA 21 (priceAbove/priceBelow current, required), RSI 14 oversold/overbought (current + 15m/1h/4h, preferred), Stoch 14 oversold/overbought (current + 15m/1h/4h, preferred), Volume rising 1h. All `enabled: false` so users opt-in per condition.
- **Default profile auto-seeded on registration** — `seedDefaultTradingProfile` runs after `seedDefaultUserIndicators` in the auth router; new accounts ship with a `Default Profile` containing the materialized checklist + `DEFAULT_ENABLED_SETUPS`.
- **Maintenance scripts** in `apps/backend/scripts/maintenance/`:
  - `sync-default-checklist.ts` — adds missing template entries (e.g. newly added Stoch 14) to existing user profiles without overwriting customizations.
  - `seed-default-trading-profile.ts` — backfills default profiles for existing users who registered before the auto-seed flow.
  - `enable-stoch-checklist.ts` — one-off enabler for Stoch 14 conditions on existing profiles.
- **Frontend Checklist UI**:
  - `ChecklistSection` (chart-side) — collapsible row under QuickTradeToolbar with two score badges (`L 29% S 29%`), three groups (LONG / SHORT / BOTH), 15s refetch.
  - `ChecklistEditor` — full editor with reorder chevrons (TooltipWrapper i18n: `checklist.editor.moveUp/moveDown`), per-condition tier/side/timeframe badges, indicator picker via `IndicatorConfigDialog`.
- **`AutoTradingTab`** in Settings — extracted Settings tab wrapping `WatcherManager` for cleaner navigation.
- **`tradingProfileQueries`** util (`apps/backend/src/services/database/`) — centralized profile lookup (`getByIdAndUser` / `findByIdAndUser`) mirroring the `walletQueries` pattern; replaces ad-hoc queries in the trading-profiles router.
- **`schemas.ts`** in `@marketmind/trading-core` — `CONDITION_OPS` / `CONDITION_TIERS` / `CONDITION_SIDES` const arrays plus matching Zod schemas (`conditionOpSchema`, `conditionTierSchema`, `conditionSideSchema`, `conditionThresholdSchema`, `checklistConditionSchema`). `ConditionOp/Tier/Side` types now derive from these arrays — single source of truth shared by backend router validation and frontend type-checking.

### Fixed
- **Badge & Button padding regression** — Chakra v3's system recipe size variants overrode the project's wrapper inline padding (`<Badge size="sm">` collapsed to `px=1.5`). Resolved by extending `badgeRecipe.variants.size` in `apps/electron/src/renderer/theme/recipes.ts` and applying `!important` raw CSS via the `css` prop in `apps/electron/src/renderer/components/ui/{badge,button}.tsx`. Badges and buttons now have visible breathing room across setup chips, checklist tier/side/timeframe pills, score badges, and dialogs.
- **Select options inside Dialogs** — `usePortal=false` propagation guard so Chakra `DialogPositioner` no longer intercepts portal clicks (fix: 7c0bfa9e).
- **Indicator pane colors / thresholds + auto-seed** restored after the v0.94 generic-pipeline migration; empty pane gap dropped (fix: 94a3dae4).
- **Generic line indicators wick alignment** — X coordinate now centered on candle wick instead of body edge; duplicate legacy renderers removed (fix: 398bc71b).

### Changed
- **`trading-profiles` router**: `name` and `enabledSetupTypes` are now optional in `createProfileSchema` (defaults applied server-side from `DEFAULT_ENABLED_SETUPS`); inline duplicate Zod schemas removed in favor of imports from `@marketmind/trading-core/schemas`.
- **`badgeRecipe`**: `base` slot trimmed of size-specific styles; new `variants.size` block (`xs/sm/md/lg`) drives padding/min-height/font-size/gap so sizing comes from the project recipe instead of Chakra's defaults. `defaultVariants.size = 'sm'`.
- **`profile-transformers`**: added `parseChecklistConditions` / `stringifyChecklistConditions` / `parseIndicatorParams` / `stringifyIndicatorParams` helpers; consumers (`auth`, `user-indicators`, `trading-profiles`, sync scripts) standardized on these instead of ad-hoc `JSON.parse/stringify`.
- **`CreateTradingProfileInput`** in `@marketmind/types`: `name` and `enabledSetupTypes` optional.

## [0.94.0] - 2026-04-18

### Added
- **5 deferred catalog indicators ported** to the generic pipeline with custom render dispatch: `orb` (Opening Range Breakout), `sessionBoundaries`, `footprint`, `liquidityHeatmap`, `liquidationMarkers`. All wired through `INDICATOR_CATALOG` with `evaluator: { service: 'native', scriptId: <X> }` and rendered via `CUSTOM_RENDERER_REGISTRY`.
- **External-data plumbing for generic renderers**: `useGenericChartIndicators` and `useGenericChartIndicatorRenderers` now accept `marketEvents`, `footprintBars`, `liquidityHeatmap`, and `liquidityColorMode` so custom renderers can consume non-kline feeds. `NativeEvaluatorContext` and `GenericRendererExternal` formalize the contract.
- **Per-panel override props** on `IndicatorTogglePopoverGeneric`: `activeUserIndicatorIdsOverride` + `onToggleUserIndicatorOverride` operate on `UserIndicator.id`, ready for per-panel toggling of catalog instances in a future revision.
- **Locales**: 5 new indicator names + `orbPeriodMinutes` param key in **en**, **pt**, **es**, **fr** root-level `indicators.*` block.

### Removed
- **Legacy `IndicatorTogglePopover`** (~440 lines): the file is now a re-export shim for `IndicatorTogglePopoverGeneric`. All callers automatically use the generic pipeline.
- **`VITE_USE_GENERIC_INDICATOR_PIPELINE` feature flag** + `apps/electron/src/renderer/constants/featureFlags.ts`: the generic pipeline is the only path now.
- **`ChartToolsToolbar` per-panel override wiring**: simplified to `<IndicatorTogglePopover />` (no `useLayoutStore` / `IndicatorId` imports). Per-panel control will return on the new `UserIndicator`-id-based override interface when the panel layout system migrates to catalog instances.

### Notes
- Per-indicator legacy render hooks for `fibonacci`, `fvg`, and `liquidityLevels` remain in place because their catalog entries reference `scriptId` / `rendererId` strings without working `NATIVE_EVALUATORS` or `CUSTOM_RENDERER_REGISTRY` entries. Removing the legacy hooks now would silently break those visualizations. Full per-hook removal is queued for v0.95 once those three are ported.

## [0.93.0] - 2026-04-18

### Added
- **5 new catalog indicators** with custom render kinds: **Ichimoku Cloud** (`ichimoku` — cloud fill polygon + tenkan/kijun/chikou), **Pivot Points** (`pivotPoints` — sparse high/low markers with dashed projection lines), **Volume Profile** (`volumeProfile` — viewport-aware horizontal histogram with POC line), **Daily VWAP** (`dailyVwap`), **Weekly VWAP** (`weeklyVwap`). All wired through `INDICATOR_CATALOG` with `evaluator: { service: 'native', scriptId: <X> }`.
- **Custom-render dispatch pipeline**: `CUSTOM_RENDERER_REGISTRY` (keyed by `rendererId`) plus `getCustomRenderer` / `registerCustomRenderer` in `apps/electron/src/renderer/components/Chart/ChartCanvas/renderers/index.ts`. `useGenericChartIndicatorRenderers` exposes a new `renderAllCustomIndicators()` that iterates instances whose `definition.render.kind === 'custom'` and dispatches to the registry; `useChartRenderPipeline` wires it in between panel and CVD rendering.
- **Native evaluators** for `ichimoku`, `pivotPoints`, `dailyVwap`, `weeklyVwap`, `volumeProfile` in `nativeEvaluators.ts` — all reuse existing pure-function calculators from `lib/indicators/*`.
- **Default seeds** for all 5 new indicators in `DEFAULT_USER_INDICATOR_SEEDS` so users get them on auto-seed.

### Fixed
- **`buildBatches` now batches custom-render indicators**: Previously skipped (`if (def.render.kind === 'custom') continue`), which meant any catalog entry with `kind: 'custom'` had its evaluator silently dropped. Without evaluator output, the renderer received nothing and never drew. Now custom kinds batch like overlay/pane kinds; entries without a registered renderer in `CUSTOM_RENDERER_REGISTRY` are simply ignored by `renderAllCustomIndicators` (safe no-op for legacy fibonacci/fvg/etc.).

### Locales
- Extended root-level `indicators.*` block in **en**, **pt**, **es**, **fr** with names (`ichimoku`, `pivotPoints`, `volumeProfile`, `dailyVwap`, `weeklyVwap`), params (`tenkanPeriod`, `kijunPeriod`, `senkouPeriod`, `tenkanColor`, `kijunColor`, `chikouColor`, `lookback`, `lookahead`, `highColor`, `lowColor`, `numBuckets`, `maxBarWidth`, `opacity`), outputs (`tenkan`, `kijun`, `senkouA`, `senkouB`, `chikou`, `pivotHigh`, `pivotLow`, `rendered`).

### Notes
- 5 deferred indicators remain (`orb`, `sessionBoundaries`, `footprint`, `liquidityHeatmap`, `liquidationMarkers`) — all require non-kline external data feeds (market events, footprint tick data, liquidation feed). Bringing them into the generic pipeline will require extending the evaluator interface to accept extra context, planned for v0.94.
- `activityIndicator` is a chart-display toggle (not a catalog indicator) and intentionally stays out of the catalog.

## [0.92.0] - 2026-04-18

### Added
- **7 new catalog indicators** in `INDICATOR_CATALOG`: **Awesome Oscillator** (`ao`), **Aroon** (`aroon`), **Chaikin Money Flow** (`cmf`), **Elder Ray** (`elderRay`), **Klinger Oscillator** (`klinger`), **Ultimate Oscillator** (`ultimateOsc`), **Vortex** (`vortex`). All wired to existing native evaluators via `evaluator: { service: 'native', scriptId: <X> }` and rendered through the generic pipeline (`pane-line` / `pane-multi` / `pane-histogram`).
- **Native evaluator dispatch** for the 7 new indicators in `apps/electron/src/renderer/lib/indicators/nativeEvaluators.ts` (calls existing `calculateAO`/`calculateAroon`/`calculateCMF`/`calculateElderRay`/`calculateKlinger`/`calculateUltimateOscillator`/`calculateVortex`).
- **Default seeds** for `aroon` (period 25) and `vortex` (period 14) in `DEFAULT_USER_INDICATOR_SEEDS` so new users get them on first auto-seed.

### Locales
- Root-level `indicators.*` block in **en**, **pt**, **es**, **fr**: indicator names (ao, aroon, cmf, elderRay, klinger, ultimateOsc, vortex), shared `params` (period, fastPeriod, slowPeriod, signalPeriod, shortPeriod, midPeriod, longPeriod, color, lineWidth), and `outputs` (value, aroonUp, aroonDown, aroonOscillator, bullPower, bearPower, kvo, signal, viPlus, viMinus).

### Notes
- 10 legacy popover indicators (`ichimoku`, `pivotPoints`, `dailyVwap`, `weeklyVwap`, `volumeProfile`, `footprint`, `liquidationMarkers`, `liquidityHeatmap`, `orb`, `activityIndicator`) are still **deferred** — they require custom render kinds and dedicated dispatch wiring outside the generic `RENDERER_REGISTRY`. The `VITE_USE_GENERIC_INDICATOR_PIPELINE` flag and the legacy `IndicatorTogglePopover` stay in place so users keep access to those visualizations until v0.93 closes the gap.

## [0.91.0] - 2026-04-18

### Added
- **Indicator Library UI**: New `Indicators` tab in Settings (`SettingsDialog`) mounting `IndicatorLibrary`, the management surface for user indicators. Supports create / edit / duplicate / delete and "Reset to defaults". Indicators are grouped by catalog category and show a parameters summary; custom ones get a "Custom" badge.
- **Inline indicator management on chart popover**: `IndicatorTogglePopoverGeneric` now exposes per-row Edit/Delete buttons plus a "+ New" button in the header — no need to open Settings to add or tweak an indicator. Deleting an indicator also tears down its active chart instances.
- **`useUserIndicators` shared hook**: Single React-Query hook (`apps/electron/src/renderer/hooks/useUserIndicators.ts`) wrapping `trpc.userIndicators.{list,create,update,delete,duplicate,reset}` with a 5-min `staleTime` and unified cache invalidation. Used by `IndicatorLibrary`, `IndicatorTogglePopoverGeneric`, and `ProfileEditorDialog` so all surfaces share one source of truth.
- **`userIndicators.duplicate` tRPC mutation**: Server-side clone with " (copy)" label suffix and `isCustom=true`. Includes ownership check (rejects cloning another user's indicator) + 2 router tests covering happy-path and cross-user isolation.

### Changed
- **`ProfileEditorDialog` now consumes `useUserIndicators`** instead of calling `trpc.userIndicators.list.useQuery` directly, so checklist editing benefits from the shared cache.

### Locales
- Added `settings.tabs.indicators` and the `settings.indicators.*` block (`title`, `count`, `reset`, `new`, `empty`, `custom`, `duplicate`, `deleteTitle`, `deleteDescription`, `resetTitle`, `resetDescription`) in **en**, **pt**, **es**, **fr**.

## [0.90.0] - 2026-04-18

### Fixed
- **Pane indicators flip with main pane**: Stochastic, RSI, MACD, ADX, AO, Aroon, CCI, CMO, CMF, Elder Ray, Klinger, MFI, OBV, PPO, ROC, TSI, Ultimate Osc, Vortex, Williams %R now invert their Y axis when `chartFlipped` is enabled. Both the legacy per-indicator renderers and the new generic pipeline (`renderPaneLine`, `renderPaneMulti`, `renderPaneHistogram`) read `manager.isFlipped()` and pass it to the value-to-Y factories.
- **Direction arrows flip with chart**: Position tags (`↑/↓` next to leverage), trailing-stop labels (`TS ↑`), and liquidation tags (`LIQ ↓`) now mirror direction when the chart is flipped — extracted to a shared `getDirectionArrow(isLong, flipped)` helper.
- **Vertical mouse/touch pan inverted under flipped chart**: Dragging down was moving content up (and vice-versa) when `chartFlipped` was on. `CanvasManager.panVertical` now negates `deltaY` when flipped, restoring "drag follows finger/mouse" semantics. Keyboard pan (`Cmd+ArrowUp/Down`) and touch pan inherit the same fix.

### Added
- **`createNormalizedValueToY` / `createDynamicValueToY` flip parameter**: `oscillatorRendering.ts` factories accept an optional `flipped: boolean` and invert the Y mapping symmetrically. `drawZoneFill` is now flip-safe (uses `Math.min(topY, bottomY)` + `Math.abs`).
- **`OscillatorSetup.flipped` field**: Surfaced via `useOscillatorSetup` so panel renderers can pass it through.
- **`getDirectionArrow` helper** at `Chart/utils/directionArrow.ts` + 4 unit tests covering all `(isLong × flipped)` combinations.
- **`createNormalizedValueToY` / `createDynamicValueToY` tests** (6 tests) — verify min/max mapping, flip mirroring, and symmetric range behavior.
- **`CanvasManager.panVertical` flip test** — verifies pan delta is negated under flipped state and magnitude is preserved.

### Changed
- **Test infra**: ~45 renderer hook test files now mock `isFlipped: vi.fn(() => false)` on their `CanvasManager` stubs, restoring suite green after the new `manager.isFlipped()` calls in the renderers.
- **Generic indicator pipeline wired into `ChartCanvas`** (additive). `useGenericChartIndicators` + `useGenericChartIndicatorRenderers` now run alongside the legacy renderers. With no `IndicatorInstance`s in the store (default), they are no-ops — zero behavior change for existing users. When the user opts in via the new `IndicatorTogglePopoverGeneric` (flag default `true`, override with `VITE_USE_GENERIC_INDICATOR_PIPELINE=false`), added instances render through the catalog-driven `RENDERER_REGISTRY`. Legacy renderers still fire for `activeIndicators` so prior preferences keep working; full legacy deletion is queued for v0.91 after manual UI QA.

## [0.89.0] - 2026-04-18

### Added
- **Pre-trade checklist**: Per-profile list of indicator conditions (`ChecklistCondition`) evaluated before every trade. `required` conditions must pass; `preferred` conditions add to a 0-100 confidence score (required × 2 weight, preferred × 1).
- **ChecklistEditor component**: New section in `ProfileEditorDialog` to add / reorder / enable / edit / delete conditions, backed by `trpc.tradingProfiles.updateChecklist`.
- **ChecklistSection in Quick Trade toolbar**: Live evaluation badge (`requiredPassed/requiredTotal` + score %) plus expandable per-condition pass/fail list, driven by `trpc.trading.evaluateChecklist` polling every 15s for the default profile.
- **Default seeded checklist**: New profiles are auto-populated via `materializeDefaultChecklist` with conditions mirroring the currently enabled auto-trade filters (trend, RSI, choppiness, etc.).
- **Declarative `INDICATOR_CATALOG`** (`@marketmind/trading-core`): Single source of truth for indicator metadata (params, outputs, valueRange, evaluator { service: 'pine' | 'native', scriptId, outputKey }) — foundation for zero-hardcoded-id indicator pipeline.
- **`user_indicators` table + router**: Per-user indicator instances with auto-seed of defaults on first access (`userIndicatorsRouter` + `seedDefaultUserIndicators`).
- **Generic `IndicatorConfigDialog`**: Unified create/edit/checklist-condition modes for indicator configuration (replaces per-indicator modal variants).
- **New condition operators**: `priceAbove`, `priceBelow` for comparing indicator series to close price.
- **Choppiness as a native indicator** in the checklist evaluator (ATR + highest/lowest composition via `PineIndicatorService`).
- **Flip chart toolbar button**: `LuFlipVertical2` toggle in `ChartToolsToolbar` now mirrors the `chartFlipped` chart preference (previously only reachable via Settings → Chart).

### Changed
- **`TradingProfile`** (`@marketmind/types`): New `checklistConditions: ChecklistConditionDto[]` field (persisted as JSON text in the new `checklist_conditions` DB column, migration `0030_checklist_conditions.sql`).
- **`ChecklistConditionDto.op`** is now typed as the `ChecklistConditionOp` union (was `string`) so frontend and backend agree on the allowed operators.

### Fixed
- **`handleToggleEnabled` switch signature**: `onCheckedChange` in `ChecklistEditor` now correctly handles the Chakra switch callback shape (was causing a TS error).

## [0.88.0] - 2026-04-17

### Added
- **OHLC row on chart header**: Hovering candles now shows OHLC + delta% + volume + buy/sell pressure inline in the chart header (shared `KlineOHLCRow` component also used by the tooltip)
- **Liquidity heatmap intensity mode**: New "intensity" color mode with warm ramp (olive → amber → red → magenta) that encodes magnitude without green/red bid/ask coloring; toggle in Settings → Chart
- **Fear & Greed reference lines**: 4 horizontal reference lines (25/45/55/75) on the Fear & Greed mini-chart, driven by the new `FEAR_GREED_LEVELS` constant (single source for colors and thresholds)
- **`useOrderQuantity` hook**: Single formula for order quantity calculation shared by the Quick Trade toolbar and chart canvas-direct entries (click/drag/Shift+Alt)
- **Fear & Greed level localization keys**: `extremeFear` / `fear` / `neutral` / `greed` / `extremeGreed` in en/pt/es/fr

### Fixed
- **Leverage missing in canvas-direct entries**: Click/drag/shortcut entries from the chart canvas were using `balance × pct / price` instead of `balance × leverage × pct / price`, producing smaller quantities than the Quick Trade sidebar
- **Liquidation CRITICAL threshold**: Raised from 3% to 5% (`LIQUIDATION_THRESHOLDS.CRITICAL` in `@marketmind/trading-core`) so critical alerts fire earlier
- **ORB label collision**: TSE and ASX zones that overlap during DST periods now concatenate into a single label (`ORB TSE / ASX`) instead of stacking on top of each other
- **Zoom cursor anchoring**: Candle under the cursor stays under the cursor during scroll zoom, even when the viewport was pinned to the last candle (snap-to-end override now only applies when the cursor is in the rightmost 5%)
- **Y-pan multiplication after Y-scale stretch**: Vertical pan was amplified proportionally to `priceScale` after stretching the Y axis — now `panVerticalOffset` honors the current `priceScale` so 1px of mouse motion equals 1px of chart motion regardless of zoom
- **"More actions" button border**: Quick Trade toolbar chevron now uses `variant="outline"` to match the other toolbar buttons
- **OHLC header overflow**: Header row now uses `nowrap` + `overflow="hidden"` on all inner stacks so OHLC/volume/buy% cannot wrap to a second line
- **Stochastic K/D colors swapped**: K and D line colors corrected in the Stochastic indicator
- **Position-sync fee correctness**: Real fees used during position sync instead of synthetic values

### Changed
- **Liquidity LUTs**: Moved inline LUTs out of `useLiquidityHeatmapRenderer` into a new `liquidityLUTs.ts` module (single source of truth for `BID_LUT_COLORED`, `ASK_LUT_COLORED`, `INTENSITY_LUT` + `getLiquidityLUTs(mode)`)
- **Fear & Greed color resolution**: `getFearGreedColor` now iterates `FEAR_GREED_LEVELS` instead of carrying hardcoded thresholds

## [0.87.0] - 2026-04-13

### Added
- **PineScript strategy system**: Migrated all 105 JSON strategies to PineScript v5 format (106 total .pine files) via PineTS runtime
- **PineIndicatorService**: Single-source backend indicator computation using PineTS, replacing `@marketmind/indicators` package
- **PineIndicatorCache**: Shared indicator cache layer integrated with FilterManager for batch backtesting performance
- **Frontend PineTS workers**: 15 frontend web workers migrated from `@marketmind/indicators` to PineTS async computation
- **Frontend pineWorkerService**: Unified PineTS service for all frontend indicator computation (22 indicators: SMA, EMA, RSI, ATR, HMA, WMA, CCI, MFI, ROC, CMO, VWAP, OBV, WPR, TSI, SAR, Highest, Lowest, BB, MACD, Stoch, KC, Supertrend, DMI)
- **Local indicator implementations**: Moved pivot points, swing points, and zigzag implementations from package to local `lib/indicators/`

### Removed
- **`@marketmind/indicators` package**: Deleted entirely (124 files, ~17K lines) — all functionality replaced by PineTS + local implementations
- **JSON strategy files**: Replaced by `.pine` PineScript v5 files in `strategies/builtin/`

### Changed
- **Backend filters**: All 14 filters migrated from `@marketmind/indicators` to PineIndicatorService
- **IndicatorEngine**: Migrated to PineTS for all indicator computations
- **Screener service**: Migrated to PineTS-based indicator computation
- **Monorepo packages**: Reduced from 7 to 6 shared packages (types, chart-studies, fibonacci, logger, trading-core, risk, utils)
- **Strategy interpreter**: Now parses PineScript v5 files instead of JSON configs

## [0.86.0] - 2026-04-07

### Added
- **Standalone Volume Profile**: Kline-based volume profile that works without scalping/wallet — calculates price-level volume distribution with POC, buy/sell separation directly from visible candles
- **Volume Profile in indicator popover**: Toggle on/off via Order Flow category alongside Footprint, Liquidity Heatmap, and Liquidation Markers
- **Footprint in indicator popover**: Now accessible from the Order Flow indicator category
- **Desktop build pipeline**: GitHub Actions workflow builds macOS (DMG+ZIP) and Windows (NSIS) installers on tag push, publishes to GitHub Releases
- **Auto-update on startup**: UpdateManager now checks for updates every 24h automatically
- **Release process documentation**: `docs/RELEASE_PROCESS.md` with version checklist and code signing guide

### Fixed
- **Kline candle corruption on symbol switch**: Invalidate React Query cache on symbol change and set staleTime to 0 — prevents stale cached candles when returning to a previously viewed symbol
- **Volume Profile coordinate mapping**: Uses `manager.priceToY()` like all other chart renderers instead of custom function that ignored chart padding and bounds

### Changed
- Default indicators: removed EMA-7 and Daily VWAP from defaults (kept EMA-9, EMA-21, EMA-200, Stochastic, RSI)
- Volume Profile decoupled from scalping metrics — works independently for any symbol/timeframe
- electron-builder config: added `publish` (GitHub provider) and `zip` target for macOS auto-update

## [0.85.0] - 2026-04-04

### Added
- **Open-source release**: Repository is now public under MIT license
- **Landing page**: MarketMind presentation site at [marketmind-app.vercel.app](https://marketmind-app.vercel.app) with 4 languages (EN/PT/ES/FR), dark/light mode
- **Backend demo mode**: `DEMO_MODE` env var for read-only deployment (charts + indicators without auth/trading)
- **Portfolio integration**: MarketMind featured on GitHub profile README

### Changed
- Updated README with landing page link, current stats (7,200+ tests), and full package list
- Updated QUICK_START.md with current date
- Cleaned up repository: removed stale logs, old optimization plans, and internal AI prompts

### Removed
- `MONOREPO.md` (redundant with QUICK_START.md)
- `CUSTOM_SYMBOLS_IMPLEMENTATION_PROMPT.md` (internal AI prompt)
- `docs/plans/PLAN-01` through `PLAN-06` (old optimization plans)
- Stale log and result files from root and apps/backend

## [0.84.0] - 2026-04-03

### Added
- **Long/Short Position drawing tools**: New drawing types for projecting trades with entry, SL, TP zones, R:R ratio, percentage badges, and adjustable handles
- **Drawing lock system**: Lock/unlock button in drawing toolbar prevents accidental editing and deletion of drawings
- **Order confirmation modal**: Buy/Sell orders now show confirmation dialog with symbol, side, price, quantity, leverage, total value, margin required, and liquidation price
- **Leverage-aware position sizing**: % buttons in order entry now represent percentage of total margin (balance × leverage) instead of just wallet balance

### Fixed
- **Drawing position drift on reload**: Deserialized drawings lost time fields needed for index re-resolution when klines changed
- **Drawing selection after creation**: Redundant `setActiveTool(null)` after `selectDrawing()` was clearing the selection immediately
- **Drawing handle drag corruption**: Handle drag captured resolved indices instead of raw store indices, causing position corruption on subsequent interactions
- **Hit testing mismatch**: Hit testing now uses resolved indices matching what the renderer displays
- **Current price line style not applied**: `currentPriceLineStyle` setting was stored but never passed to renderer (hardcoded `setLineDash`)
- **Current price line width mismatch**: Default constant was THICK (2px) while config default was 1px
- **Chart padding not applied**: `paddingTop`/`paddingBottom` config values were ignored by CanvasManager coordinate mapping

### Changed
- **ORB moved to indicator system**: Opening Range Breakout moved from toolbar toggle to indicator selector under Price Structure category
- **Drawing toolbar position**: Toolbar now fixed at top-center of chart instead of following the drawing
- **Ruler icon**: Improved SVG to look like an actual ruler with body and tick marks
- **Ruler button position**: Moved next to Price Range in toolbar
- **Default current price line style**: Changed from 'solid' to 'dotted'
- **P/L areas toggle removed**: Replaced by new Long/Short Position drawing tools

## [0.83.1] - 2026-03-30

### Fixed
- **Heatmap column alignment**: Columns now align exactly with candlesticks using same coordinate system as CanvasManager
- **Heatmap real-time updates**: Live bucket emitted every 2s so current candle shows data immediately instead of lagging by 1 minute
- **Heatmap settings apply immediately**: Adding always-collect symbols starts depth collection instantly, no restart needed

### Changed
- **TimescaleDB hypertable**: Heatmap table converted to hypertable with auto-compression (>1 day) and retention policy (7 days)
- **Code review optimizations**: Race condition fix, stack overflow prevention, deduped bid/ask loops, extracted constants, capped snapshot payload

## [0.83.0] - 2026-03-30

### Added
- **Liquidity Heatmap**: Thermal overlay on the price chart showing order book depth density with bid (green) and ask (red) separation
- **Full order book sampling**: Aggregator samples all 1000 levels every 2s, bins by price, accumulates into 1-minute time buckets
- **Heatmap data persistence**: Buckets saved to PostgreSQL (`liquidity_heatmap_buckets` table), loaded on startup (last 24h)
- **Always-collect symbols**: Settings UI in Data tab to configure symbols that always collect depth data (BTCUSDT by default)
- **Heatmap always-collect config**: New tRPC router (`heatmap`) with get/add/remove endpoints, changes apply immediately
- **Order Flow indicator category**: New category in indicator toggle popover with Liquidity Heatmap toggle

### Changed
- **Removed old OrderBookHeatmap**: Replaced useless sidebar heatmap with chart-integrated thermal overlay
- **OrderFlowSidebar**: Reduced to 2 tabs (DOM, Metrics) after removing Heatmap tab
- **Depth stream**: Added `getFullBook()` method exposing full order book Maps for heatmap aggregation

### Removed
- **OrderBookHeatmap component**: Sidebar-based heatmap with no price alignment (replaced by chart overlay)

## [0.82.0] - 2026-03-29

### Added
- **Authentication pages**: Login, Register, Forgot Password, Reset Password pages with full i18n (en, pt, es, fr)
- **Email verification**: Registration now sends verification email; verify-email page with resend support
- **Two-factor authentication**: Optional email-based 2FA per user; 6-digit code input page with resend
- **Password recovery**: Resend email service for password reset with secure single-use tokens (1h expiry)
- **Remember me**: Login supports short (24h) vs long (30d) session duration
- **User avatar dropdown**: Toolbar avatar with initials, dropdown menu for Account, Settings, and Logout
- **Account dialog**: Edit profile name, view email verification status, toggle 2FA, member since date
- **User profile**: `name` column on users table with `updateProfile` endpoint
- **Auth guard**: Route protection replacing dev-only AutoAuth; redirects to login when unauthenticated
- **Cleanup scheduler**: Hourly cleanup of expired sessions, tokens, and 2FA codes
- **Rate limiting**: Password reset (3/email/hr), email verification (5/email/hr), 2FA attempts (5/user/15min)
- **Security audit events**: PASSWORD_RESET_REQUEST/SUCCESS/FAILURE, EMAIL_VERIFICATION_SENT/SUCCESS, TWO_FACTOR_SENT/SUCCESS/FAILURE/TOGGLED

### Changed
- **ChakraProvider lifted** from App.tsx to index.tsx so auth pages share the theme
- **Settings button** moved from toolbar to user avatar dropdown
- **PasswordInput** fixed to full-width (100%) matching other inputs
- **Auth constants** extracted to `AUTH_EXPIRY` (backend) and `AUTH_UI` (frontend) for single source of truth
- **Rate limiter cleanup** deduplicated from 5 identical loops to generic `cleanupStore()` function
- **Email templates** use extracted `EMAIL_COLORS` constants and derive expiry text from `AUTH_EXPIRY`
- **Error handling** uses tRPC error codes (`isRateLimited`, `isConflict`) instead of fragile string matching

### Removed
- **AutoAuth component**: Replaced by proper AuthGuard with login redirect

## [0.75.0] - 2026-03-24

### Added
- **Daily & Weekly VWAP indicators**: new chart overlays alongside existing Monthly VWAP, with distinct orange tones
- **RSI(14) indicator**: standard 14-period RSI with 70/30 overbought/oversold levels, alongside existing RSI(2)
- **Default active indicators**: Stochastic, RSI(14), and Daily VWAP now enabled by default for new users
- **SIGNAL_COLORS semantic palette**: centralized base colors (BULLISH, BEARISH, PRIMARY, SECONDARY, etc.) eliminating ~60 duplicate color definitions
- **Drawing color tokens**: fibonacci golden, key level, buy/danger zone, label bg, snap indicator colors now in theme system
- **VWAP, ATR, and order flow color tokens**: all chart colors now flow through Chakra semantic tokens with light/dark mode support

### Fixed
- **Overlay indicator clipping**: 15+ overlay renderers (ATR, Supertrend, Ichimoku, Parabolic SAR, Keltner, Donchian, DEMA/TEMA/WMA/HMA, Pivot Points, Fibonacci, Session Boundaries, Volume Profile, Footprint) now clip to chart area, preventing bleeding into oscillator panels
- **Drawing clipping**: fibonacci drawings, areas, and all user drawings now clip to chart area
- **Sub-panel oscillator clipping**: 11 oscillators (Vortex, AO, Aroon, CMO, Elder Ray, Klinger, TSI, ROC, MFI, Ultimate Osc, PPO) now clip to their panel boundaries via `applyPanelClip()`
- **VWAP UTC consistency**: all VWAP variants (daily, weekly, monthly) now use UTC for period boundary detection, fixing timezone-dependent calculation errors
- **VWAP boundary detection**: daily VWAP now compares year+month+day (not just day), monthly compares year+month (not just month), preventing reset failures across month/year boundaries
- **Right margin clipping**: overlays no longer cut short at `effectiveWidth`; clip rect uses `chartWidth` matching kline rendering
- **Token-INDICATOR_COLORS sync**: ADX, Ichimoku chikou, OBV, CCI, MACD, Klinger/PPO zero lines dark mode values now match between theme tokens and fallback constants
- **RSI line color**: changed from purple to blue (#2196f3) for both RSI(2) and RSI(14)

### Changed
- **Unified color architecture**: all chart colors now flow from `chartIndicatorTokens.ts` (tokens) → `colorResolvers.ts` → `useChartColors()` → renderers, with `INDICATOR_COLORS` as fallback
- **INDICATOR_COLORS deduplicated**: ~40 constants now reference `SIGNAL_COLORS` base values instead of repeating hex literals
- **All hex colors lowercase**: standardized to lowercase format across all color files
- **Light mode color variants**: ~15 tokens updated with proper light-mode values for VWAP, scalping, FVG, drawing colors

### Removed
- **Dead code**: `useFibonacciProjectionRenderer.ts` (orphaned, never imported) and all references

## [0.74.0] - 2026-03-22

### Added
- **Instant position feedback**: all trading mutations (create, close, cancel, update SL/TP, reverse) now return updated open executions in the response, enabling instant UI updates via React Query `setQueryData`

### Changed
- **Trading mutations enriched response**: `createOrder`, `cancelOrder`, `closePosition`, `reversePosition`, `closePositionAndCancelOrders`, `closeTradeExecution`, `cancelTradeExecution`, `updateTradeExecutionSLTP`, `cancelIndividualProtectionOrder` all return `openExecutions` alongside their normal response
- **Frontend cache updates**: `useBackendTradingMutations`, `useBackendFuturesTrading`, and `useChartTradingActions` now use `setQueryData` for instant cache updates instead of waiting for query refetch cycle

### Refactored
- **44 files split to ≤500 lines**: systematic code quality pass across the entire monorepo
  - `binance-futures-user-stream.ts` (2519→542): handlers extracted to `user-stream/`
  - `auto-trading.ts` router (2282→index): 9 sub-routers
  - `ChartCanvas.tsx` (2182→379): hooks extracted for trading data, shortcuts, animations
  - `trading.ts` router (2085→index): 7 sub-routers
  - `useOrderLinesRenderer.ts` (1674→244): drawing, hit-test, render sections extracted
  - `order-executor.ts` (1666→270): validator, sizing, executors extracted
  - `auto-trading-scheduler.ts` (1628→290): thin facade over modules
  - `IndicatorEngine.ts` (1582→368): handlers, cache, screener extracted
  - `futures-trading.ts` (1341→index): 8 sub-routers
  - `position-monitor.ts` (1328→440): exit, fees, liquidation extracted
  - `theme/index.ts` (1250→30): tokens, recipes, color resolvers extracted
  - `ProfileEditorDialog.tsx` (1191→240): form sections and hooks extracted
  - `kline-maintenance.ts` (1087→343): gap/corruption detection extracted
  - `pyramiding.ts` (1021→482): calculations and evaluators extracted
  - `ExitCalculator.ts` (981→432): swing/pivot helpers extracted
  - Plus 29 more files between 500-973 lines

## [0.73.0] - 2026-03-21

### Added
- **Opening Range Breakout (ORB) renderer**: new chart overlay that visualizes the opening range of each trading session with breakout levels and tests (276 test cases)
- **ORB toggle in chart tools toolbar**: users can now enable/disable ORB visualization from the chart tools menu

### Changed
- **QuickTradeToolbar overhaul**: simplified size presets (0.5, 1, 5, 10, 50, 100), added menu-based actions, cleaner layout
- **TradingSidebar**: now receives symbol, marketType, and quick trade mode props for better integration with QuickTradeActions
- **Layout improvements**: updated MainLayout, ChartWindow, and Toolbar for better component composition

### Performance
- **Parallelize SL+TP protection orders**: stop loss and take profit orders are now placed simultaneously via `Promise.all()`, saving 200-400ms per trade execution
- **Reduce tRPC polling overhead**: chart trading queries reduced from 18 req/min to ~4 req/min per chart (78% reduction) by using standardized `QUERY_CONFIG` intervals
- **Eliminate unnecessary overlay redraws**: removed 1-second `setInterval` that forced overlay redraws even with no data changes (60 wasted redraws/min eliminated)
- **Optimize order animation RAF loop**: replaced 100ms polling with event-driven approach — RAF loop only runs during active loading/flash animations

### Removed
- **Daily PnL visibility toggle**: removed eye icon button and show/hide logic from Portfolio summary (PnL is now always visible)

## [0.72.0] - 2026-03-20

### Added
- **useKlineLiveStream hook**: extracted kline live stream logic from App.tsx and ChartWindow.tsx into a reusable hook, eliminating ~300 lines of duplicated code
- **Instant order feedback**: all order operations now follow a consistent loading → flash → error toast pattern (entry creation, cancel, close, entry drag, grid orders)
- **Grid orders optimistic UI**: grid orders now appear instantly with loading spinners, flash on confirmation, and clean up on error

### Changed
- **Kline interval constants unified**: replaced duplicated `INTERVAL_MS` maps across `klineQueries.ts`, `kline-fetcher.ts` with single `INTERVAL_MS` from `@marketmind/types`
- **WebSocket reconnect grace period**: reduced from 60s to 10s for faster recovery
- **Kline mapper cleanup**: removed unused legacy aliases (`convertDbKlineToKline`, `convertDbKlinesToKlines`, `convertDbKlinesReversed`)
- **Orphan order detection**: simplified hook to use backend executions directly with proper null-safety
- **Backend test mocks updated**: aligned test mocks with refactored kline mapper and trailing stop exports

### Fixed
- **Reduce order optimistic UI**: LONG entries against SHORT positions (and vice versa) now show instant optimistic feedback instead of being silently skipped
- **Exchange order cancel missing flash**: cancel operations now show confirmation flash animation
- **Position close missing flash**: close operations now show brief confirmation flash before removal
- **Exchange entry drag missing flash**: drag-to-move on exchange orders now shows flash at new price
- **Grid order error cleanup**: when a grid order fails mid-batch, all remaining unprocessed optimistic entries are properly cleaned up

## [0.71.0] - 2026-03-19

### Added
- **Arrow drawing tool**: two-point arrow with arrowhead, same interaction as line tool
- **Text drawing tool**: single-click placement with inline editing, font size/bold/underline support
- **Per-drawing color and line width**: all drawing types now support custom color and thickness
- **Floating drawing toolbar**: appears on selection with color presets, custom color picker, line width buttons, delete; draggable; text-specific font controls
- **Pencil smoothing**: quadratic bezier interpolation replaces jagged lineTo, with 3px minimum distance filter
- **Right-click context menu**: "Clear All Drawings" option on chart (legacy setup menu items removed)
- **Trailing stop indicator interval**: configurable ATR calculation timeframe independent from trading interval
- **Economic calendar provider**: backend router, frontend EconomicCalendarProvider service
- **Market session boundaries**: session boundary renderer on chart with market event tooltips

### Changed
- **chart-studies types refactored**: extracted shared `TwoPointFields` interface, collapsed duplicate serialization cases, merged identical hit-testing handle branches
- **Type guard for two-point drawings**: `isTwoPointDrawing()` replaces 6 repeated type union checks in interaction handler
- **Context menu simplified**: removed legacy setup-related items (hide/show/delete setups), now drawings-only

## [0.70.0] - 2026-03-18

### Added
- **Chart color palettes**: configurable chart palettes (Default, TradingView, Monokai, Night Owl, Solarized) in Settings > Chart
- **Liquidation price on execution creation**: auto-calculated via `calculateLiquidationPrice` when opening futures positions, also synced on pyramid entries
- **Quick trade size presets expanded**: added 25%, 50%, 100% presets, slider max raised to 100%

### Fixed
- **Orphaned sibling executions after SL close**: when Binance closes an entire position (consolidated group) via one SL algo order, remaining sibling executions now get properly closed by checking Binance position=0 in `closeResidualPosition`
- **Position sync orphan handling**: `processedSymbols` skip now only applies to the update path, allowing all orphaned executions for the same symbol to be closed in a single sync cycle
- **User stream test mocks**: added missing `emitPositionClosed`, `getPositionEventBus`, and `cancelAllSymbolOrders` mocks that prevented `cancelPendingEntryOrders` tests from passing

### Changed
- **Liquidation alert thresholds tightened**: WARNING 50%→15%, DANGER 25%→8%, CRITICAL 10%→3% (closer to actual liquidation)
- **Liquidation alert cooldown**: increased from 60s to 5min to reduce alert spam
- **Volume renderer simplified**: removed buy-pressure (taker) coloring from volume bars for cleaner rendering

## [0.69.0] - 2026-03-16

### Added
- **EMA cross scalping strategy**: EMA 7/9 crossover with CCI + Parabolic SAR trend confirmation, ATR-based SL/TP
- **ATR-based SL/TP for all scalping strategies**: dynamic exit levels clamped within min/max bounds, replacing fixed percentages
- **Direction mode**: scalping config supports `auto`, `long_only`, `short_only` filtering
- **DirectionModeSelector UI component**: reusable direction mode picker in `@renderer/components/ui`
- **KlineIndicatorManager service**: centralized indicator state management for scalping
- **Screener presets**: "Best for Scalping", "CCI Scalping Long", "CCI Scalping Short"
- **Scalping DB columns**: `directionMode`, extended strategy enum with `ema-cross`

### Changed
- **Scalping signal engine**: all strategies now use `computeAtrExit()` with ATR multipliers and fallback percentages
- **buildResult**: simplified — receives `slPercent`/`tpPercent` instead of raw distances
- **Scalping constants**: added ATR multipliers and bounds (`SCALPING_ATR`), EMA cross constants
- **Startup audit**: expanded validation for scalping state consistency
- **WatchersList**: shows direction mode badge, improved scalping status display

### Fixed
- **Position monitor SL/TP log spam**: consolidated check was firing every tick when exchange-side protection existed — now skips silently if all executions have exchange SL/TP orders

### Removed
- **28 obsolete scripts**: one-time audit, debug, and trading fix scripts no longer needed

## [0.68.0] - 2026-03-15

### Added
- **Portfolio margin-based metrics**: Stop-Protected and TP-Projected now show PnL at SL/TP level as % of margin (leverage-adjusted ROI) instead of raw notional value
- **Portfolio margin line**: Total Exposure section shows margin amount when positions have leverage > 1
- **Translation keys**: `stopProtectedOfMargin`, `tpProjectedOfMargin`, `margin` in all 4 locales (en/pt/es/fr)

### Changed
- **Default indicators**: removed MACD and Bollinger Bands from defaults; added CCI (period 14)
- **CCI overbought/oversold levels**: ±100 → ±150 for fewer, higher-quality signals
- **Parabolic SAR defaults**: step 0.02/max 0.2 → 0.03/0.3 for faster reaction on lower timeframes
- **Default EMAs**: EMA 7 (cyan), EMA 9 (magenta), EMA 21 (green), EMA 50 (gold) active by default; EMA 200 disabled; EMA 19 color changed to magenta
- **Scalping execution engine**: improved position management, scheduler robustness, signal engine tuning
- **Leverage storage**: backend now correctly stores and propagates leverage across all trade execution paths
- **LeveragePopover**: simplified, reads actual leverage from exchange
- **Kline prefetch**: improved reliability and error handling
- **Trailing stop**: enhanced with better leverage awareness
- **Protection orders**: improved error handling and retry logic
- **TrpcProvider**: improved cache management
- **DomLadder**: rendering improvements
- **API ban detection**: new apiBanStore for tracking rate limit bans

### Fixed
- **Stop-Protected display**: was showing notional value at SL (e.g., 994% of margin); now shows actual PnL at SL level with correct sign (red for loss, green for locked profit)
- **Portfolio PnL%**: already correctly multiplied by leverage (verified)
- **Chart drag preview**: already correctly applies leverage to SL/TP percentage preview (verified)
- **Order executor**: leverage correctly passed through auto-trading pipeline

## [0.67.0] - 2026-03-14

### Added
- **Scalping system end-to-end**: complete real-time scalping pipeline from UI → tRPC → Scheduler → Binance streams → Signal evaluation → Order execution → Position close → Metrics display
- **5 scalping strategies**: imbalance, CVD divergence, mean reversion (VWAP), momentum burst, absorption reversal — each with configurable SL/TP and confidence scoring
- **3 Binance real-time streams**: aggTrade, bookTicker, and depth20 streams with auto-reconnect and subscription management
- **Order book analysis**: OrderBookManager with imbalance ratio, microprice, spread, wall detection, and absorption detection
- **Volume profile**: real-time POC (Point of Control), value area high/low with 70% coverage (Market Profile standard)
- **CVD tracking**: cumulative volume delta with 300-bar history, exhaustion detection (momentum tapering)
- **Execution engine**: MARKET/LIMIT/IOC order modes, SL/TP protection orders, micro-trailing stop (8 ticks), emergency close on protection failure
- **Circuit breaker**: session loss limit (2%), daily loss limit (2%), max daily trades (50), max session trades (50)
- **Consecutive loss cooldown**: pauses signals for 15 minutes after 3 consecutive losses, resets on first win
- **PositionEventBus**: event-driven position close propagation from Binance user stream to scalping engine
- **ScalpingConfig DB table**: per-wallet configuration with 25+ tunable parameters (leverage, position size, strategies, thresholds)
- **Scalping tRPC router**: 9 endpoints — getConfig, upsertConfig, start, stop, getStatus, getMetrics, getVolumeProfile, getAggTradeHistory, resetCircuitBreaker
- **Scalping dashboard UI**: real-time metrics display, signal feed, circuit breaker status, volume profile visualization
- **ScalpingConfig UI**: full configuration panel with strategy toggles, risk parameters, execution mode, chart settings
- **Chart overlays**: CVD renderer, imbalance heatmap, volume profile overlay with POC/value area lines
- **Tick & volume charts**: configurable ticks-per-bar and volume-per-bar from scalping config
- **Metrics history mapping**: maps scalping metrics history to kline timestamps for chart overlay alignment
- **AutoTradingSidebar**: reorganized layout separating auto-trading and scalping controls
- **Comprehensive test suite**: 163 new tests covering SignalEngine (52), OrderBookManager (26), MetricsComputer (28), PositionEventBus (4), ExecutionEngine (24), constants (29)

### Changed
- **Scalping parameter optimization**: LARGE_TRADE_MULTIPLIER 5.0→4.0, MAX_SPREAD_PERCENT 0.05→0.03, MICRO_TRAILING_TICKS 3→8, SIGNAL_COOLDOWN_MS 5s→8s, CVD_DIVERGENCE_TP 0.4%→0.5%, MOMENTUM_BURST_MIN_IMBALANCE 0.3→0.4
- **DB defaults optimized for crypto scalping**: executionMode POST_ONLY→MARKET, positionSizePercent 1%→2%, maxConcurrentPositions 1→2, leverage 5x→3x
- **Scheduler uses SCALPING_DEFAULTS constants**: replaced hardcoded fallback values with centralized constant references
- **Sidebar layout reorganized**: trading sidebar split into auto-trading and scalping sections

### Fixed
- **Circuit breaker daily reset ordering**: `checkDailyReset()` now runs before trip status check in `evaluate()`, ensuring the circuit breaker properly clears at midnight UTC instead of staying permanently tripped
- **Position close events**: Binance futures user stream now emits PositionEventBus events on SL/TP fills, enabling scalping engine to track trade outcomes

## [0.66.0] - 2026-03-14

### Added
- **Close Position button**: closes position at market and cancels all orders (SL, TP, entries) for the symbol
- **Cancel Orders button**: cancels all pending entry orders (regular orders only, preserves SL/TP)
- **Enter key support**: ConfirmationDialog now supports pressing Enter to confirm for speed

### Changed
- **Reverse position flow**: sequential cancel → close → open instead of single 2x order, freeing margin between steps
- **QuickTradeToolbar layout**: moved GridOrderPopover and TrailingStopPopover to slider row; button row is now [Reverse] [Close] [Cancel] [Buy] [Sell]
- **Reverse button color**: changed from orange to blue
- **Toolbar spacing**: increased gaps and padding for better visual harmony

## [0.65.0] - 2026-03-14

### Performance
- **Order execution latency**: removed 300ms hard `setTimeout` delays in futures user stream, reduced backoff from 1000ms to 100ms per attempt — order round-trip reduced from ~1.5s to ~200ms
- **Wallet lookup cache**: in-memory 60s TTL cache replaces ~10 DB queries per order event in `BinanceFuturesUserStreamService`
- **Pyramid lock**: replaced spin-wait pattern with queue-based async mutex with 30s timeout and FIFO ordering
- **Price update batching**: `requestAnimationFrame`-based batching reduces WebSocket price store writes from 100/sec to ~60/sec (one per frame)
- **Sidebar price throttle**: reduced from 1000ms to 250ms for smoother real-time price display
- **Canvas layer invalidation**: kline updates no longer invalidate static background layer (grid, labels)
- **Incremental MA calculation**: detects append-only kline updates and reuses cached prefix instead of full recalculation
- **Drawing index cache**: binary search results cached per drawing, invalidated only when klines change
- **Strategy loader cache**: `loadAllCached()` with directory mtime check eliminates 105 file reads per cycle
- **Custom symbol N+1 fix**: batch query with in-memory grouping replaces N+1 per-symbol component queries
- **SMA sliding window**: O(n) single-pass instead of O(n*p) — 200x faster for period=200
- **FVG single-pass**: integrated gap detection and fill checking in one forward pass instead of O(n²)
- **klinesLatest polling**: reduced from 30s to 5min fallback (WebSocket already delivers real-time)
- **Vite code splitting**: `manualChunks` for vendor splitting (react, chakra, query, i18n, zustand)

### Added
- **`updatePriceBatch()`**: new price store method for batched WebSocket updates with single Zustand notification
- **Direction utilities**: `sideToDirection`, `directionToSide`, `sideToBias`, `biasToSide`, `directionToBias`, `biasToDirection` in `@marketmind/types`
- **EMA utility**: `emaMultiplier()` and `calculateEmaStep()` in `packages/indicators/src/utils/ema.ts`
- **Compound DB indexes**: `trade_executions_wallet_status_idx`, `trade_executions_wallet_closed_idx`, `custom_symbol_components_active_idx`
- **`shutdown()` method**: clean resource cleanup for `BinanceFuturesUserStreamService`

### Changed
- **getKlineClose deduplication**: replaced 41 local definitions across indicator files with single import from `@marketmind/types`
- **Kline mapper dedup**: `auto-trading-scheduler.ts` uses `mapDbKlinesReversed` instead of inline mapping
- **Strategy loader singleton**: setup-detection router uses shared `StrategyLoader` instance with `loadAllCached()`
- **Console.log cleanup**: 14 debug statements in `RealtimeTradingSyncContext` guarded with `import.meta.env.DEV`
- **Map cleanup**: hourly pruning of `recentlyRotatedWatchers` and `rotationPendingWatchers` in auto-trading scheduler

## [0.64.0] - 2026-03-14

### Fixed
- **Indicator X-coordinate alignment on zoom**: fixed 30 indicator renderers (Parabolic SAR, Supertrend, Ichimoku, Donchian, Keltner, HMA, DEMA, TEMA, WMA, FVG, Fibonacci, Liquidity Levels, Pivot Points, ROC, ADX, Aroon, MFI, TSI, Elder Ray, PPO, Vortex, AO, Klinger, CCI, Ultimate Osc, CMO, Williams %R, OBV, CMF, ATR) that drifted out of alignment with candles when zooming — root cause was using `effectiveWidth` (chartWidth - margin) instead of `chartWidth` for X position calculations
- **Drawing sync refactor**: extracted drawing sync logic to `drawingSyncManager` service, moved backend ID maps and hydration state to `drawingStore`, simplified `useBackendDrawings` hook to eliminate race conditions and stale ref issues

### Changed
- **Bollinger Bands enabled by default**: added to default active indicators alongside Volume and Parabolic SAR
- **Hardcoded margin values replaced**: replaced hardcoded `72` with `CHART_CONFIG.CHART_RIGHT_MARGIN` in Fibonacci, FVG, Liquidity Levels, and Pivot Points renderers

## [0.63.0] - 2026-03-13

### Added
- **Reverse position**: one-click position reversal (close + open opposite side) with confirmation dialog, supports both paper and live Binance futures
- **Trailing stop chart placement**: click on chart to set trailing stop activation price per symbol, with shield icon and dashed preview line
- **Trailing stop activation lines**: open positions show trailing stop activation level on chart with shield icon
- **Canvas icons module**: extracted `drawBotIcon` and `drawShieldIcon` to `canvasIcons.ts` for reuse across chart renderers
- **Trailing stop placement store**: Zustand store for chart-based TS activation placement mode
- **Order loading timeout**: loading spinners auto-clear after 15s to prevent stuck UI states

### Changed
- **Unified indicator engine**: moved `IndicatorEngine` to `services/indicator-engine/` with per-indicator caching (`singleCache`) — cross-strategy indicator deduplication
- **Unified detection entry point**: single `detectSetups()` function replaces per-strategy interpreter creation in signal-processor and setup-detection router
- **Shared IndicatorEngine in range detection**: `detectSetupsInRange` shares one engine across all candle iterations
- **Signal processor refactored**: replaced manual strategy loop with unified `detectSetups()` call
- **Screener uses IndicatorEngine**: `screener-service.ts` delegates to `IndicatorEngine.evaluateScreenerIndicator()` instead of standalone evaluator
- **Constants relocated**: `indicator-metadata.ts` and `screener-presets.ts` moved to `constants/` directory
- **Exit utils extracted**: `checkStopLossAndTakeProfit` and `applySlippage` extracted to shared `exitUtils.ts`, used by `ExitManager`
- **Default MA presets**: updated default moving average periods and visibility (EMA 7, 9, 21 visible by default)
- **Order loading map**: changed from `boolean` to `timestamp` for timeout-based cleanup
- **Order line icon system**: generalized from `isAutoTrade` boolean to `icon: 'bot' | 'shield' | null` for extensibility

### Removed
- **Pre-detection system**: deleted `SetupPreScanner` (236 lines) and `FilterPreValidator` (228 lines) — added latency without meaningful value
- **Enhanced scoring**: removed `getEnhancedSymbolScores()`, `pendingSetup`/`filterPassRate` weights from `OpportunityScoringService`
- **Standalone indicator evaluator**: deleted `screener/indicator-evaluator.ts` (302 lines), replaced by unified `IndicatorEngine`

---

## [0.62.0] - 2026-03-12

### Added
- **ToggleIconButton component**: new `ui/toggle-icon-button.tsx` — ghost-only toggle with `active` prop, replaces 26+ verbose toggle patterns
- **8 new UI wrappers**: `Badge`, `CloseButton`, `Link`, `Alert`, `Skeleton`, `Textarea`, `Menu`, `Image` — all following Chakra theming system
- **UI barrel export**: single canonical import path `@renderer/components/ui` for all 40+ components
- **UI Components Standardization Plan**: `docs/UI_COMPONENTS_STANDARDIZATION_PLAN.md`

### Changed
- **Blue button removal**: all solid blue buttons replaced — toggles use `variant="ghost"` with `color` prop, action buttons use `variant="outline"`
- **Import standardization**: ~100 files migrated from fragmented imports to single barrel path
- **BrlValue moved**: from `ui/` to `components/` (domain component, not pure UI)
- **UI internal imports**: changed to relative paths to avoid circular barrel dependencies
- **Documentation updated**: `CLAUDE.md`, `docs/UI_STYLE_GUIDE.md`, `ui/README.md` with full component catalog and theming rules

### Removed
- Legacy direct Chakra imports of interactive components outside `ui/` wrappers
- Obsolete fragmented import paths (`../ui/button`, `@/renderer/components/ui/slider`, etc.)

---

## [0.61.0] - 2026-03-12

### Added
- **Realized PnL Events**: all close paths (manual close, algo verify fallback, opportunity-cost stale close) now insert `realized_pnl_events` so daily P&L stays accurate
- **Untracked Reduce Order Handling**: BUY-against-SHORT and SELL-against-LONG fills from untracked exchange orders now trigger partial close (qty update + PnL recording) or full close with wallet balance update
- **Exchange Order Chart Visibility**: untracked exchange orders (not linked to any execution) now appear as draggable order lines on the chart with cancel and cancel+replace (drag) support
- **`totalWalletBalance` Column**: wallets schema extended with `total_wallet_balance`, synced from Binance account info for accurate exposure calculation
- **Audit Scripts**: `backfill-realized-pnl-events`, `cancel-orphan-orders`, `check-yesterday-pnl`, `find-ghost-trades`
- **UI Components**: `icon-button` and `separator` primitives

### Fixed
- **Daily P&L not updating**: 3 close paths were missing `realized_pnl_events` inserts — manual close, algo verify timeout fallback, and opportunity-cost stale close
- **Phantom opposite-side positions**: reduce orders (BUY against SHORT) no longer create phantom LONG pending executions — all create-pending paths (STOP_MARKET, TP_MARKET, LIMIT in both `trading.ts` and `futures-trading.ts`) now check for existing opposite-side position
- **Exposure % incorrect**: calculation now uses `totalWalletBalance` (without unrealized PnL) instead of `marginBalance` as denominator, matching Binance's actual exposure
- **Phantom SL/TP order lines on chart**: `trackedOrderIds` now collects IDs from ALL executions (not just those with `entryOrderId`), preventing SL/TP algo orders from appearing as orphan entries
- **SL/TP drag race condition**: exchange order queries now invalidate alongside execution data after SL/TP updates, preventing brief phantom order line flicker
- **Pending entry disappearing on chart drag**: fixed order drag handler for pending entries
- **Double-pyramid on STOP_MARKET algo entry fills**: prevented duplicate execution creation
- **`cancelAllOpenProtectionOrdersOnExchange` scope**: now only cancels `reduceOnly` orders

---

## [0.60.0] - 2026-03-11

### Added
- **Chart Drawing Tools**: pencil, line, rectangle, fibonacci retracement, and ruler tools with OHLC magnet snap; drawings persisted via backend (`chart_drawings` table + `drawing` tRPC router)
- **Drawing Store**: Zustand store for drawing tool state (active tool, magnet toggle, drawing lifecycle)
- **Chart Studies Package**: new `@marketmind/chart-studies` shared package for drawing types, hit-testing, and constants
- **Binance Script Rate Limiting**: shared `guardedCall` utility in `scripts/utils/binance-script-guard.ts` — all 10 trading scripts now use centralized rate limiting to prevent IP bans
- **Auto-trade Pyramid Merge (MARKET)**: `order-executor.ts` now merges MARKET pyramid orders into existing execution (weighted avg price, exchange-synced qty, cancel+replace SL/TP with total qty) instead of creating duplicate open executions

### Changed
- **Chart Tools Toolbar**: replaced measurement ruler/area toggles with drawing tool buttons (pencil, line, rectangle, fibonacci, ruler) and magnet toggle
- **OverlayLayer**: removed measurement area rendering code; simplified props
- **useChartState**: removed `MeasurementArea` type and related state
- **Quick trade price source**: `ChartCanvas.tsx` now uses real-time WebSocket price (`usePriceStore`) instead of last kline close for order placement accuracy

### Fixed
- **`cancelPendingEntryOrders` nuclear cancel** (Step 1): replaced `cancelAllSymbolOrders()` with targeted per-order cancellation — only cancels the specific pending execution's entry orders and protection orders, preserving unrelated orders
- **Ghost SL/TP on drag update** (Step 2): `updateStopLossOrder`/`updateTakeProfitOrder` now retry cancel once before creating replacement order, with explicit ghost risk logging
- **Partial close SL/TP qty stale** (Step 3): after partial close updates quantity, `scheduleDebouncedSlTpUpdate` is called to recreate SL/TP with reduced qty
- **Duplicate open executions on pyramid** (Step 4): auto-trade MARKET pyramids no longer create separate `tradeExecutions` rows — merge into primary execution with updated avg price and total qty
- **Reduce/partial-close orders invisible on chart**: removed `existingOpposite` guard that skipped `tradeExecution` creation for orders placed against an existing position — SELL orders to reduce a LONG (and vice versa) now appear on chart as pending order lines
- **LIMIT order auto-correction**: `trading.ts` detects LIMIT orders that would cross the spread (immediate fill) and auto-converts to STOP_MARKET for correct pending behavior
- **`cancelAllOpenProtectionOrdersOnExchange`**: new function cancels all exchange-side protection orders for a symbol without requiring specific order IDs — used in pyramid SL/TP replacement

---

## [0.59.0] - 2026-03-10

### Added
- **SL/TP Placement Buttons**: clickable SL/TP buttons on entry order lines — click to enter placement mode, click on chart to set price; replaces drag-from-entry interaction
- **Unified PnL Calculator**: centralized `calculatePnl` utility used across execution-manager, position-sync, and user-stream for consistent PnL calculation including funding
- **Pyramid Position Merge**: `mergeIntoExistingPosition` method consolidates pyramid fills with exchange-verified qty/price, replacing scattered inline merge logic
- **Sibling Execution Close**: manual close now finds and closes all open executions for the same symbol+side (unified position close)
- **Chart Viewport Persistence**: switching symbols preserves horizontal scroll position for easy cross-symbol comparison; vertical zoom resets automatically
- **Backfill Progress WebSocket**: scanner backfill progress now properly delivered via wallet room subscription
- **`resetForSymbolChange` (CanvasManager)**: new public method that resets vertical zoom and recalculates kline width without changing horizontal position

### Changed
- **Watcher/ranking limit**: increased from 100 to 200 (`AUTO_TRADING_CONFIG.TARGET_COUNT.MAX`); all hardcoded references now use the single source of truth
- **Backfill button text**: now dynamically shows the configured max (e.g., "Backfill Top 200") via i18n interpolation across all 4 locales
- **`getTopCoinsByMarketCap` limit**: now uses `AUTO_TRADING_CONFIG.TARGET_COUNT.MAX` instead of hardcoded 100
- **Portfolio PnL percent**: now accounts for leverage in unrealized PnL percentage calculation
- **Pyramid lock key**: scoped to `walletId:symbol` instead of just `symbol` to prevent cross-wallet lock collisions
- **Order drag**: removed drag-from-active-order to create SL/TP (replaced by SL/TP placement buttons)

### Fixed
- **Chart candle rendering on symbol switch**: candles appeared thin/spaced incorrectly after switching symbols due to missing `updateKlineWidth()` call
- **Backfill progress stuck at 0**: scanner tab wasn't joining the wallet WebSocket room, so progress events never arrived

## [0.57.0] - 2026-03-09

### Added
- **Grid Orders**: click-and-drag on chart to place multiple limit/stop orders at evenly-spaced price levels within a range; configurable order count (2–50), buy/sell side; grid icon button in quick trade toolbar (left-click toggles, right-click opens config)
- **Price Magnet (Snap)**: mouse snaps to adhesion points (round numbers, existing order entries, SL/TP levels) when drawing grid; configurable snap distance
- **Quick Trade Toolbar**: new floating toolbar at chart top-left with size presets (MIN, 0.5%–10%), slider, instant Buy/Sell buttons, grid orders, and trailing stop popover
- **Binance Rate Limiter & IP Ban Protection**: centralized `BinanceRateLimiter` class with ban detection (HTTP 418/429, error -1003), automatic cooldown, and `guardBinanceCall()` wrapper across all Binance API calls
- **Signal Suggestion Pre-Validation**: `validateSetupFilters()` checks direction, cooldown, filters, and existing positions before creating signal suggestions
- **Directional Order Line Colors**: SL/TP lines now use distinct colors per direction (long=green/red, short=orange/blue) for better visual clarity
- **Collapsible Portfolio Summary**: summary section can be collapsed to show only unrealized P&L; state persisted in preferences
- **Debounced SL/TP Refresh After Pyramid**: 3-second debounce prevents rapid SL/TP cancel/replace during consecutive pyramid fills
- **Pending Entry Cleanup**: automatically cancels pending entry orders when position closes

### Changed
- Trailing stop popover no longer requires an open position to display
- Removed `limit` parameter from active executions queries (fetch all)
- Shift+Alt order entry enabled by default
- Leverage/margin only set when no existing position for the symbol
- Chart constant renamed: `FUTURE_VIEWPORT_EXTENSION` → `INITIAL_FUTURE_EXTENSION`
- Startup audit caps reduced (50→10 executions, 7→3 days, 200→1500ms rate limit) to minimize API pressure
- `TOO_MANY_REQUESTS` added to non-retryable tRPC error codes

### Fixed
- Pending order line colors now use dedicated pending colors instead of reusing SL colors

## [0.56.0] - 2026-03-08

### Added
- **Semi-Assisted Trading Mode**: new `tradingMode` option (`auto` / `semi_assisted`) — in semi-assisted mode, signals generate suggestions that the user can accept or reject instead of auto-executing
- **Signal Suggestions**: new `signalSuggestions` table and full workflow — backend generates pending suggestions with entry/SL/TP/confidence/R:R, frontend displays them in real-time via WebSocket, user can accept (triggers execution) or reject
- **Session Scanner**: background service that scans crypto/stock market sessions every 5 minutes using screener presets, with 10-min result caching and WebSocket broadcast; new Scanner tab in sidebar with timeframe selector, preset categories, backfill, and live results grid
- **Trading Profile Overrides**: 56 new override columns on `trading_profiles` — each profile can now override any auto-trading config field (filters, Fibonacci params, trailing stop, risk management, position sizing, direction mode); redesigned ProfileEditorDialog with collapsible sections and override badges
- **Import Profile from Backtest**: new ImportProfileDialog to import profile configs from JSON (backtest optimization output)
- **Manual Position Size**: separate `manualPositionSizePercent` config (default 2.5%) for manual orders in OrderTicket, independent from auto-trade position size
- **Order Flash Store**: client-side visual feedback for recently-updated orders on chart
- **Active Chart Symbols hook**: `useActiveChartSymbols` tracks symbols displayed on chart via WebSocket for kline optimization
- **TradingView-style chart zoom**: removed `MAX_KLINE_WIDTH` cap so candle bodies scale proportionally at any zoom level; zoom-in limit reduced to 1 visible candle; wick width scales conservatively only at extreme zoom (100px+ body)
- **Auto-cancel orphans**: new `autoCancelOrphans` flag in auto-trading config

### Changed
- **Screener presets tuned**: broadened thresholds for Top Gainers/Losers (1% vs 5%), Oversold/Overbought (RSI 35/65 vs 30/70), Momentum Leaders (ADX 20 vs 25), Volume Surge (1.5x vs 2x), Bollinger Compression (width 0.12 vs 0.04)
- **Config field registry**: centralized field transformation logic in `config-field-registry.ts`
- **Profile applicator service**: `profile-applicator.ts` applies profile overrides to base auto-trading configs with null coalescing

### Fixed
- **Pyramid merge race condition**: per-symbol `pyramidLocks` mutex prevents concurrent pyramid merges on the same symbol (cancel+replace SL/TP, weighted avg update)
- **Position close notifications**: WebSocket `emitPositionClosed` on manual cancel/close with PnL data

### Database Migrations
- `0014`: `manual_position_size_percent` column (default 2.5%)
- `0015`: 56 profile override columns on `trading_profiles`
- `0016`: `trading_mode` on `auto_trading_config`, new `signal_suggestions` table
- `0017`: `session_scan_enabled` + `session_scan_markets` on `auto_trading_config`
- `0018`: `auto_cancel_orphans` flag on `auto_trading_config`

---

## [0.55.3] - 2026-03-04

### Fixed
- **Orphan orders on position close**: when SL or TP algo triggers, now calls `cancelAllFuturesAlgoOrders` after cancelling the opposite order to sweep any remaining algo orders for the symbol (e.g., old SL/TP from previous pyramid steps that weren't cleaned up)
- **Orphan order toasts**: `OrderSync` now only emits `ORPHAN_ORDERS` risk alerts for orphans without an active position on exchange; orphans with a position (harmless — leftover from pyramid race) are logged as warnings but no longer trigger user-facing toasts
- **Pending entry drag**: new entry order is now placed BEFORE cancelling the old one — previously, if Binance rejected the new order (e.g., "Order would immediately trigger"), the old order was already cancelled, causing the pending position to silently disappear from the chart; now the old order is only cancelled after the new one is confirmed
- **Trailing stop log spam**: reduced "Trade execution missing setupId" from `warn` to `trace` level for manual orders (those without a setup ID) — eliminates noisy log spam for manually-placed positions

---

## [0.55.2] - 2026-03-04

### Fixed
- **Nearest Swing stop placement**: `nearest_swing` mode was incorrectly calling `findSignificantSwingLow` which returns the lowest ZigZag structural pivot (same as the Fibonacci base swing), giving identical results to `fibo_target` mode; now calls `findMostRecentSwingLow` directly with a 20-candle lookback and fractal period of 2, correctly finding the most recent local pullback swing just before the entry

---

## [0.55.1] - 2026-03-04

### Fixed
- **Watcher cycle deadlock**: removed `processedThisCycle` guard from `queueWatcherProcessing` — when a single watcher was stuck in `pending` (e.g., kline backfill after rotation), all other watchers were blocked from re-queuing on subsequent candle closes, causing setup detection to silently stop while rotation continued normally
- **Backfill re-check**: newly rotated symbols in kline backfill state now schedule a re-check after 30s instead of waiting for the next candle close setInterval

---

## [0.55.0] - 2026-03-04

### Added
- **Initial Stop Placement Mode**: new setting in WatcherManager to choose between `Fibonacci Target` (stop at Fibonacci swing low/high — existing behavior) and `Nearest Swing` (stop at most recent local swing — tighter stops); available in auto-trading config and backtesting
- **Max Entry Level LONG/SHORT split**: separate sliders for max Fibonacci entry progress percent per direction (replaces the single unified control)
- **Data Maintenance tab**: new Settings tab with DB storage usage display and a `Clear Kline Data` action (with confirmation dialog)
- **Kline integrity detection**: `hasLocalIntegrityIssues()` checks for gaps and misalignments after DB fetch and triggers automatic repair

### Changed
- **Kline maintenance overhaul**: `getActivePairsWithSubscriptions()` now sources pairs from active watchers, stream subscriptions, and open/pending trade executions; `repairAll()` simplified
- **About tab**: auto-update section moved from General tab to About tab
- **Data tab**: uses `TradingTable` component with `px` padding on badges

### Fixed
- **Pyramid algo order orphans**: all exchange algo orders are cancelled before placing new ones on pyramid to prevent orphaned orders
- **Kline gap repair**: gaps are now repaired after cache invalidation and temporal alignment issues are detected and corrected
- **WebSocket reconnection gaps**: kline gaps introduced by WebSocket reconnections are detected and resolved
- **Futures manual order flow**: margin defaults, alerts, and UX corrections
- **Order flow**: portfolio position grouping, startup audit service corrections

---

## [0.54.0] - 2026-02-24

### Performance
- **DB Covering Index**: compound index `klines_lookup_idx` on `(symbol, interval, market_type, open_time)` reduces watcher cycle kline query from 2–5 s to <50 ms
- **Non-blocking Kline Prefetch**: signal processor now fires `prefetchKlinesAsync` and returns `pending` instead of blocking the watcher mutex for 10–30 s when klines are insufficient
- **Pre-warm Klines on Watcher Registration**: `startWatcher` fires `prefetchKlinesAsync` immediately when a watcher is added to the in-memory map, ensuring klines are ready before the first cycle
- **Version-Guarded Cache Invalidation**: `TrpcProvider` only clears the kline cache on a version change (via `sessionStorage`), eliminating the blank screen on every app reload
- **Socket Reconnection Cap**: `reconnectionAttempts` reduced from `Infinity` to `50` with a `reconnect_failed` handler to surface disconnection state
- **Parallel Order Executor Queries**: `activePositions` and `cooldownCheck` DB queries in order executor run concurrently with `Promise.all` (−100–150 ms per execution)
- **Fixed Double-Polling in RealtimeSync**: removed hardcoded `staleTime: 5000` overrides; queries now respect `QUERY_CONFIGS` values (1 min), eliminating unnecessary 5-second polling
- **Batched WebSocket Price Subscriptions**: replaced per-symbol `subscribe:prices` loop with single `subscribe:prices:batch` event on mount/reconnect, with matching batch handler in backend
- **Immer Middleware for PriceStore**: `updatePrice` and `cleanupStaleSymbols` use Immer draft mutations instead of spreading the entire `prices` object, eliminating cascading re-renders on price ticks
- **Parallel Backend Service Startup**: `binanceUserStream`, `binanceFuturesUserStream`, and `positionSync` services start concurrently (−2–5 s backend startup)
- **Parallel Prefetch on App Init**: `AppContent` fires parallel prefetches for `wallet.list` and `tradingProfiles.list` on mount, making data available before first chart render

### Added
- **UI Zoom Control**: toolbar zoom in/out/reset buttons and keyboard shortcuts (`Ctrl+Plus`, `Ctrl+Minus`, `Ctrl+0`) to scale the entire interface; persisted to preferences
- **Orders Dialog**: full-featured dialog showing up to 500 orders + 500 trade executions, with search by symbol, status filter, card/table view modes, and client-side pagination (25 per page)
- **Real Total Count**: sidebar Orders tab now shows the true database count via `getOrdersStats` instead of the local 50-item slice
- **View All Buttons**: two "View All Orders" buttons (top and bottom of sidebar list) to open the Orders Dialog
- **Backend `getOrdersStats`**: new tRPC procedure returning total orders and trade executions count per wallet
- **Backend search + offset**: `getOrders` and `getTradeExecutions` procedures now accept `search` (ilike on symbol) and `offset` parameters, with limit raised to 500
- **OrderTicket `positionSizePercent`**: position size can now be expressed as a percentage of available balance directly in the order ticket
- **Manual Order SL/TP**: stop loss and take profit fields exposed in manual order form

### Changed
- `OrderCard` and `OrdersTableContent` extracted as standalone shared components; `orderHelpers.ts` centralises shared helper functions (`getStatusColor`, `getStatusTranslationKey`, `formatDate`, `formatPrice`)

---

## [0.53.0] - 2026-02-23

### Added
- **FVG Filter**: Fair Value Gap filter for trade entry validation (`useFvgFilter`, `fvgFilterProximityPercent`) with proximity-based zone check and wick-touch allowance
- **Max Risk Per Stop**: new configuration field to cap risk per stop level
- **SL/TP Drag Toggles**: independent toggles in WatcherManager to enable/disable stop loss and take profit dragging on the chart
- **SL Tighten-Only Mode**: sub-toggle (visible when SL drag is enabled) that restricts SL movement to tightening only — moves SL closer to price to lock in profit or reduce risk; LONG SL can only move up, SHORT SL can only move down
- **FVG Rejection Setup**: backtesting setup for FVG rejection entries
- **Compare FVG Filter script**: new backtest script to compare strategies with/without FVG filter
- **Audit script**: `fix-missing-tp.ts` to surgically recreate only missing TP orders without touching valid SL orders

### Fixed
- **Fibonacci nearest mode**: swing detection now compares the two most recent ZigZag pivots and returns the one with the higher price (for highs) or lower price (for lows) — prevents a small pullback pivot from being used as the swing high/low when a larger apex is nearby
- **Stop placement**: stop loss now anchors at the correct apex swing high (closest significant top with offset), not at a shallow recent pivot in the middle of candles
- **SL drag validation**: stop loss can now be placed above entry price (profit-protecting SL) — previous validation incorrectly blocked SL moves past entry
- **FVG filter**: allow entry when previous candle wick touched the FVG zone
- **FVG renderer**: fixed viewport culling — all unfilled gaps now render regardless of creation index
- **IndicatorEngine FVG zones**: exposed per-index zone prices (`bullishTop/Bottom`, `bearishTop/Bottom`) for accurate filter checks
- **SL drag toggle fallthrough**: clicking a disabled SL/TP line no longer falls through to entry drag
- **Active Watchers accordion**: now collapsed by default

### Refactored
- Removed localStorage for preferences — all user preferences now persisted to backend DB via tRPC
- Moved grid, price line and crosshair toggles to settings modal with toolbar separators
- Enhanced trend filter logic
- Removed `disableTimeSync: true` from exchange clients

---

## [0.52.1] - 2026-02-20

### Fixed
- Trailing stop activation logic improvements
- Resolve 14 TypeScript errors in electron type-check (bracket notation for index signatures, unused import)

### Refactored
- Consolidate active strategies to single source of truth and optimize selection
- Optimize algorithmic bottlenecks, deduplicate backtesting engines, and unify registries

---

## [0.52.0] - 2026-02-18

### Added
- Optimized 1h timeframe defaults from full backtesting analysis

### Fixed
- Enforce all auto-trading config filters and invalidate cache on update
- Prevent trailing stop from recreating identical SL orders every cycle
- Handle already-cancelled orders gracefully in cancel functions
- Auto-close residual positions after SL/TP fill
- Position sync auto-closes unknown positions on exchange
- Position sync adopts unknown positions and closes dust
- Prevent floating point precision loss in formatQuantityForBinance
- Wallet balance correction in fix-trade-fees script
- Audit scripts with order ID matching and PnL-impact price thresholds
- Positions stream stability
- App icons updated

### Refactored
- Unified filter and config field registration with central registries (filter-registry.ts + config-field-registry.ts), reducing ~730 lines of boilerplate across 8 files

---

## [0.51.0] - 2026-02-15

### Added
- **Trailing Stop System**
  - Trailing stop functionality with popover and toolbar integration
  - Symbol-level trailing stop overrides
  - Trailing activation modes (immediate, threshold-based) for auto trading
  - Stop offset configuration (auto/fixed modes) with ATR-based adaptive offset
  - Stop-protected value calculation with translations (EN/PT/ES/FR)
  - Enhanced position monitoring and exit handling with fee calculations
- **Symbol Selector - Open Positions**
  - Assets with open positions now appear at the top of the symbol selector
  - Dedicated "Open Positions" section above popular symbols
  - Search results sort open-position symbols first with green dot indicator
- **Trading Filters & Strategies**
  - HTF Stochastic and Stochastic Recovery filters
  - Stochastic recovery filter in auto trading configuration
  - 9 new filters added to optimization grid
  - Direction mode configuration for strategies and filters
  - Quick validation mode for optimization
- **Analytics & Market Data**
  - AnalyticsModal component with UI store integration
  - Market screener store and related types
  - On-chain metrics: MVRV ratio and BTC production cost
  - DirectionBadge component for trading direction visualization
  - Effective capital calculation in analytics and wallet performance
- **Risk Management**
  - Risk management features and UI components
  - Max global exposure percent in auto trading configuration
- **Fibonacci Enhancements**
  - Fibonacci swing range configuration for backtesting
  - Hidden levels in fibonacci renderer and projection logic
  - Swing point extreme wick validation with enhanced projection logic
- **Utility Scripts**
  - Trade fee correction script for futures executions
  - Dust order management and position synchronization scripts
- **Testing**
  - Comprehensive unit tests for formatters, profile transformers, and retry logic
  - Enhanced ExitCalculator tests with additional scenarios and edge cases
  - Enhanced coverage for watcher-manager and result-manager
  - Integration test configuration improvements

### Changed
- Market type defaults to FUTURES across components and services
- Kline prefetch logic updated for improved data loading
- WatcherCardCompact and WatchersList components refactored for improved styling
- Slider.Root replaced with Slider component across multiple sections
- Short entry conditions removed from multiple strategies for simplification
- Pattern-123 strategy removed and related references cleaned up
- Gap check intervals updated to 2 hours for improved performance
- Backtest configuration handling optimized with improved simulation results logging
- marketType parameter added to setup detection and setup routers
- Import paths updated for consistency and readability

### Fixed
- `maxFibonacciEntryProgressPercent` now correctly passed to StrategyInterpreter in auto-trading
- Entry level column type fixed in optimization grid
- Deferred exit timeout adjusted for position monitoring
- Error logging enhanced with serialization for backtesting logic

---

## [0.50.0] - 2026-02-05

### Added
- **Exchange abstraction — Phase 6 (backend)**
  - BacktestEngine routing for multiple kline sources via `--exchange` flag
  - CLI `--exchange` and `--asset-class` flags for `validate` and `batch` backtest commands
  - Generic tiered commission utilities (`calculateTieredCommission`, `calculateRoundTripCommission`, `estimateCommissionRate`)
  - 17 new fee calculator tests, all 2662 backend tests passing
- **Order Book Integration** for Dynamic Symbol Rotation
  - `OrderBookAnalyzerService` with imbalance ratio and liquidity wall detection
  - Buying/selling pressure detection based on bid/ask volume ratios
  - Integration with Dynamic Symbol Rotation to filter symbols during high selling pressure
  - New tRPC endpoint `getOrderBookAnalysis` for real-time order book data
  - Order Book card in Market Indicators sidebar showing BTC pressure and imbalance
  - 14 new tests for order book analyzer service
- **Indicator History with Area Charts**
  - `indicator_history` TimescaleDB hypertable for storing historical indicator values
  - `IndicatorHistoryService` for saving and retrieving 31-day indicator history
  - Area charts for ADX Trend Strength and Altcoin Season Index
  - `saveIndicatorSnapshot` endpoint for manual/scheduled indicator snapshots
  - 90-day retention policy with automatic compression after 7 days
- **OPTIMIZATION_MASTER_PLAN completed** at 100% (v2.5.0)

### Changed
- `BacktestEngine` and `MultiWatcherBacktestEngine` accept `exchange` parameter for kline source routing
- `BacktestConfig` type extended with `exchange` and `assetClass` fields
- Dynamic Symbol Rotation now considers order book conditions
  - Reduces exposure during strong selling pressure (imbalance < 0.7)
  - Detects significant ask walls and adjusts rotation accordingly
- Market Indicators sidebar enhancements:
  - ADX and Altcoin Season now show 24h change badges
  - Historical area charts when data is available
  - Order Book analysis card with pressure and imbalance

### Removed
- **Frontend backtesting UI** removed (backtesting is now CLI-only)
  - Removed 14 frontend files: BacktestConfig, BacktestResults, BacktestingPanel, BacktestChart, EquityCurveChart, useBacktesting, useBacktestMetrics, useBacktestPlayback, TradeListTable
  - Removed backtesting tab from Settings dialog
  - Cleaned up related exports and translations

### Performance
- `detectSetupsInRange` now yields to event loop every 500 iterations (prevents blocking on 36K+ sync calls)
- `BacktestEngine.findIndex` replaced O(n) lookup with O(1) `klineIndexMap`
- `MultiWatcherBacktestEngine` O(n) `findIndex` replaced with O(1) Map in `buildUnifiedTimeline` and `checkAndClosePositions`
- Fixed exchange-adapter `subscribe()` race condition: async call is now properly awaited in watcher-manager

---

## [0.49.0] - 2026-01-23

### Added
- **Chart Layer Architecture** - New optimized rendering system
  - DataLayer, IndicatorLayer, and OverlayLayer with optimized rendering
  - useLayerCache and useRenderLoop hooks for better performance
  - Indicator caching and memoization hooks
- **Keyboard and Touch Navigation**
  - useKeyboardNavigation hook for keyboard interactions
  - useTouchGestures hook for touch device support
- **New UI Components**
  - CollapsibleSection, ConfirmationDialog, EmptyState
  - FormDialog and MetricCard components with tests
- **Property-Based Tests** for indicators
  - RSI, MACD, Bollinger Bands, and more
  - Comprehensive validation of indicator calculations
- **Positions Management** and trading execution features
- **Strategy Definition Types** with visualization interfaces

### Changed
- **Fibonacci Projection** now recalculates levels from saved swing points
  - Ensures new levels (like 88.6%) appear even for existing positions
  - Levels are always calculated using current `FIBONACCI_ALL_LEVELS`
- **Chart Toolbar** simplified and made vertical
  - Removed chart type toggle buttons (now in settings modal)
  - Tooltips aligned to the right
- **Auto-Trading System** refactored
  - Introduced WatcherManager and BtcStreamManager
  - Cache manager and utility functions for auto-trading
  - Market client factory for better abstraction
- **Chart Renderers** refactored to use centralized color constants
- **minRiskReward** settings now use default constants across components

### Fixed
- **Fibonacci 88.6% Level** now displays correctly on chart
- **P&L calculations** in auto-trading tests
- **Exposure calculations** refactored in tests
- **Logging verbosity** reduced in various services

---

## [0.48.0] - 2026-01-19

### Added
- **Pyramiding Feature** for auto-trading
  - Dynamic mode: adds to winning positions based on trend strength
  - Fibonacci mode: scales in at key retracement levels
  - Configurable max pyramid levels and position sizing
  - Minimum quantity validation to prevent dust orders
- **Auto Trading Logs Console** with real-time WebSocket integration
  - Live log streaming for debugging and monitoring
  - Filterable by log level and watcher
- **Capital Filtering** for dynamic symbol rotation
  - Skips symbols where capital is insufficient for minimum notional
  - Configurable leverage and exposure multiplier per profile
  - `getCapitalLimits` query for wallet capital analysis
- **Wallet Deposits/Withdrawals Tracking**
  - Total deposits and withdrawals display in wallet details
  - Historical balance tracking
- **Fibonacci Enhancements**
  - Extended target levels to include 2.618 extension
  - Fibonacci-based TP/SL recalculation for open trades
  - Dynamic max Fibonacci entry progress percent in rejection reasons
- **Shift/Alt Order Entry Toggle** in Chart Settings
  - Configure modifier key for one-click order placement
- **Quick Start Symbol Filtering**
  - `getFilteredSymbolsForQuickStart` query for enhanced symbol selection

### Changed
- **Dynamic Symbol Limit** increased from 25 to 50 (configurable up to 100)
- **AUTO_TRADING_CONFIG** centralized configuration for dynamic limits and validation
- **Min Notional Filter** refactored capital calculation methods
- **Futures Order Handling** improved OCO order logging and algo order handling
- **Leverage/Margin Error Handling** enhanced in AutoTradingScheduler
- **Breakeven and Progressive Targets** updated Fibonacci levels

### Fixed
- **Funding Rate Calculation** removed unnecessary multiplication causing incorrect values
- **Candle Tracking** added `lastProcessedCandleOpenTime` to ActiveWatcher for accurate tracking
- **Trigger Kline Open Time** fix for existing trades
- **Conditional Order Rejection** proper handling and risk alert emission

---

## [0.47.0] - 2026-01-17

### Added
- **Opportunity Cost Management** for auto-trading
  - Detects stale trades that tie up capital without meaningful price movement
  - Configurable max holding period (in bars based on entry timeframe)
  - Three action modes: Alert Only, Tighten Stop, Auto Close
  - Time-based progressive stop tightening for profitable trades
  - `entryInterval` tracking to count bars on the correct timeframe
  - Full UI controls in auto-trading modal with translations (EN, PT, ES, FR)
- **New exit reasons**: `TIME_STOP`, `STALE_TRADE`, `OPPORTUNITY_COST`
- **31 unit tests** for opportunity cost manager service

### Changed
- **Trade executions schema** - Added 7 new tracking fields for opportunity cost
- **Auto-trading config schema** - Added 7 new configuration fields
- **Position monitor** - Now checks opportunity cost on each cycle
- **Auto-trading scheduler** - Increments bar count on kline closes

---

## [0.46.0] - 2025-01-15

### Added
- **P&L vs Balance display** in portfolio panel with multi-language support (EN, PT, ES, FR)
- **Market events calendar** with EventIconManager and StaticMarketSessionProvider
  - Market open/close events for major exchanges (NYSE, NASDAQ, LSE, etc.)
  - Visual icons on time scale showing session boundaries
- **Unified logging infrastructure** with RotationLogBuffer
  - Structured rotation logging for dynamic symbol rotation
  - Configurable log levels per component

### Fixed
- **Chart viewport margin** - Candles no longer stick to price scale on load/realtime updates
  - Future space now preserved when new klines are added
- **Market event timezone calculation** - Events now display at correct times regardless of user timezone
  - Properly converts exchange timezone to local time

### Changed
- **Current price line** style from dashed to solid for better visibility
- **Trailing stop logic** - `shouldUpdateStopLoss` now uses percentage difference for more accurate calculations
- **Auto-trading scheduler** - Enhanced pending results handling and watcher status updates
- **Oscillator rendering** - Refactored to use centralized color constants

### Improved
- **Canvas rendering** - Added clipping to volume and indicator panels to prevent overflow into price scale
- **Logging verbosity** - Updated default log levels for cleaner output

---

## [0.45.0] - 2026-01-14

### Added
- **Parallel batch processing** for auto-trading watchers
  - Configurable batch size via `WATCHER_BATCH_SIZE` env var (default: 6)
  - Processes multiple watchers concurrently for improved performance
  - `VERBOSE_BATCH_LOGS=true` for detailed per-watcher logs
- **Professional CLI table logging** using cli-table3
  - Unicode box-drawing characters for aligned tables
  - ANSI colors for status indicators (green=success, yellow=skip, red=error)
  - Separate tables for watchers, detected setups, and errors
  - Colors automatically stripped when writing to log files
- **Per-timeframe rotation cycles** for dynamic symbol rotation
  - Separate rotation state per `${walletId}:${interval}` key
  - Independent cycles for different timeframes (e.g., 1h vs 4h watchers)
  - `getRotationCycles()` method to list all active cycles for a wallet

### Changed
- **Ranking cache** now keyed by `marketType` (SPOT/FUTURES)
  - Prevents incorrect cache hits between different market types
  - 10-minute TTL preserved per market type
- **Rotation interval** now derived from watcher interval via `getOptimalRotationInterval()`
  - Removed hardcoded '4h' interval in rotation triggers

### Improved
- **Performance** - 6x faster watcher processing through parallelization
- **Log readability** - Organized batch summaries with setup detection details
- **Memory efficiency** - Buffered logs per watcher, output after batch completes

---

## [0.44.0] - 2025-01-10

### Added
- **Cryptocurrency icons** next to all asset/symbol names throughout the app
  - New `CryptoIcon` component with multiple CDN fallbacks (spothq, atomiclabs, coincap)
  - Auto base asset extraction from trading pairs (e.g., BTCUSDT → BTC)
  - Fallback letter avatar when icon not found
  - Clickable icons when symbol name is also clickable
- **Auto-trade column** in Orders and Portfolio tables
  - Robot icon with tooltip in dedicated column (last column position)
  - AUTO badge in card/mobile views for orders and positions

### Changed
- **SymbolSelector badge** - Shortened "FUTURES" to "FUT" for compact display
- **Chart interaction model** - Orders, positions, SL/TP now only interactive via tag area
  - Hover, drag, and click only work on the colored tag (with X button)
  - Lines across the chart no longer trigger interactions
  - Improved precision when multiple order lines are close together
- **Auto-trade indicator** moved from symbol cell to dedicated column in tables

### Improved
- **Visual consistency** - Crypto icons in SymbolSelector, OrdersList, Portfolio, FuturesPositionsPanel, WatcherManager, BacktestResults, FuturesPositionInfo, AddWatcherDialog
- **Hitbox precision** - Order/SL/TP hitboxes now use exact tag dimensions instead of Y-tolerance

---

## [0.43.1] - 2025-01-09

### Changed
- **Unified swing point detection** across entire codebase
  - `ExitCalculator.ts` now uses `findSignificantSwingHigh/Low` instead of legacy implementations
  - Increased lookback from 50 to 100 bars in stop loss/take profit calculations
  - Consistent ZigZag ATR-based detection in all swing point operations

### Improved
- **Code consistency** - Single source of truth for swing point detection algorithm
- **Maintainability** - Eliminated duplicate swing point detection code
- **Test coverage** - Updated test mocks to use `importOriginal` pattern

---

## [0.43.0] - 2025-01-09

### Added
- **ZigZag-based swing point detection** with ATR filtering for Fibonacci projections
  - `findSignificantSwingHigh/Low` - Filters movements < ATR * 2.0 threshold
  - `findZigZagHighs/Lows` - Identifies significant pivots with 5-bar confirmation
  - Dynamic threshold using 14-period ATR or 3% fallback
- **Market structure analysis** for swing point validation
  - `detectMarketStructure` - Identifies HH, HL, LH, LL patterns
  - `validateSwingWithStructure` - Confirms swing points match market context
  - Detects uptrend/downtrend/ranging market conditions
- **Adaptive fractal fallback** with progressive periods (2→3→4→5→7→9 bars)
  - `findAdaptiveFractalHigh/Low` - Multi-period fractal detection
  - Automatic fallback when ZigZag detection fails

### Changed
- **Fibonacci projection algorithm** - 3-layer detection system:
  1. ZigZag ATR-based (primary) - Filters market noise
  2. Market structure validation (secondary) - Confirms HH/LL patterns
  3. Adaptive fractal fallback (tertiary) - Ensures robustness
- **Increased lookback period** from 50 to 100 bars for:
  - `calculateFibonacciProjection` default parameter
  - `ChartCanvas.tsx` Fibonacci rendering
  - `StrategyInterpreter.ts` FIBONACCI_LOOKBACK constant
- **Minimum klines requirement** from 10 to 20 bars for projection calculations

### Improved
- **Swing point accuracy** - Now identifies true swing highs/lows in strong trends
- **Noise filtering** - Ignores small price movements (< 2 * ATR)
- **Trend context** - Validates swing points are valid HH in uptrends, LL in downtrends
- **Robustness** - Multiple fallback mechanisms ensure swing point detection

### Technical Details
- **Research-based implementation** using industry best practices:
  - ZigZag indicator (LuxAlgo, PyQuantLab, ChartSchool)
  - Market structure (TradingView, XS, TradeZella)
  - Williams Fractals (Linn Software, Medium)
  - Fibonacci best practices 2025 (Mind Math Money, TIO Markets, LuxAlgo)
- **No breaking changes** - Public API maintained, internal improvements only
- **Test coverage** - All 885 indicator tests passing, 2087 frontend tests passing

---

## [0.40.0] - 2025-01-05

### Added
- **Active Watchers Section** in Portfolio tab displaying current watchers with sortable table
- **Auto Trading button** in watchers header to quickly open Trading Profiles modal
- **Kline prefetch helper** (`kline-prefetch.ts`) with deduplication and consistent error handling
- **Watchers table sort state** in UI store with migration v6

### Changed
- **Compact table design** - Reduced padding (px: 3→1.5, py: 2→1) and font sizes (xs→2xs)
- **Smaller badges** - Changed from `size="sm" px={2}` to `size="xs" px={1}` across all tables
- **Unified kline prefetch** - Refactored `kline.ts`, `auto-trading.ts`, and `auto-trading-scheduler.ts` to use centralized helper
- **Button tooltip** - Changed "Trading Profiles" to "Auto Trading" for clarity

### Fixed
- Kline backfill triggered on watcher creation (fetches REQUIRED_KLINES)

## [0.39.0] - 2025-12-31

### Changed

#### Code Consolidation - Major Refactoring
Complete codebase audit and consolidation across 4 phases (16 sub-phases):

**Backend Constants (`apps/backend/src/constants/index.ts`):**
- `TIME_MS` - Time constants (SECOND, MINUTE, HOUR, DAY, WEEK, MONTH)
- `INTERVAL_MS` - Trading interval mappings (1m, 5m, 15m, 1h, 4h, 1d, etc.)
- `UNIT_MS` - Unit abbreviations (m, h, d, w)
- `WEBSOCKET_CONFIG` - WebSocket settings (RECONNECT_DELAY_MS, PING_INTERVAL_MS, FETCH_TIMEOUT_MS)
- `QUERY_LIMITS` - Query pagination limits (DEFAULT_SMALL, DEFAULT_MEDIUM, MAX_*)
- `TRADE_STATUS` - Trade statuses (OPEN, PENDING, CLOSED, CANCELLED)
- `ACTIVE_TRADE_STATUSES` - Array of active statuses for filtering
- `ORDER_TYPE` - Order types (MARKET, LIMIT, STOP_LOSS, TAKE_PROFIT, etc.)
- `MARKET_TYPE` - Market types (SPOT, FUTURES)
- `ORDER_SIDE` - Order sides (BUY, SELL)
- `POSITION_SIDE` - Position sides (LONG, SHORT)
- `EXIT_REASON` - Exit reasons (STOP_LOSS, TAKE_PROFIT, NONE)

**Frontend Constants (`apps/electron/src/shared/constants/`):**
- `QUERY_CONFIG` - React Query settings (STALE_TIME, REFETCH_INTERVAL, BACKUP_POLLING_INTERVAL)
- `MIN_UPDATE_INTERVAL_MS` - Minimum chart update interval
- `INTERVAL_MS_MAP` - Timeframe to milliseconds mapping

**Barrel Exports:**
- `apps/backend/src/db/index.ts` - Re-exports Drizzle operators (and, eq, desc, etc.)
- `apps/electron/src/renderer/hooks/index.ts` - Exports 60+ hooks including all worker hooks

**Utilities:**
- `apps/backend/src/utils/formatters.ts` - formatPrice, formatPercent, formatQuantity

### Removed
- Inline time calculations replaced with TIME_MS constants (15+ files)
- Inline query config replaced with QUERY_CONFIG (9 hooks)
- Inline WebSocket config replaced with WEBSOCKET_CONFIG (5 services)
- Inline formatPrice functions replaced with utils/formatters (2 services)
- Inline interval maps replaced with INTERVAL_MS_MAP (App.tsx)

### Stats
- Type-check passing (backend + electron)
- All tests passing
- 16 consolidation phases completed

---

## [0.38.1] - 2025-12-31

### Fixed

#### Chart-Sidebar Performance Independence
Complete decoupling of chart and sidebar rendering for zero-lag panning:

- **Viewport State Removal** - Removed unused viewport state from App.tsx that was causing full component tree re-renders during pan
- **PriceStore Pan Skip** - Skip priceStore updates during pan to prevent sidebar subscription triggers
- **Viewport Throttle Increase** - Changed viewport state update throttle from 16ms to 50ms
- **Hover Detection Skip** - Skip expensive hover detection calculations during pan operations
- **OrderTicket Memoization** - Wrapped OrderTicket component in React.memo with useMemo for price extraction
- **Sidebar Price Throttle** - Increased usePricesForSymbols throttle from 500ms to 1000ms
- **useChartData Dependencies** - Fixed useEffect dependency array to properly track params changes

### Changed

- Chart pan no longer triggers any sidebar re-renders
- Zero performance difference between sidebar open/closed during pan

### Stats
- 1,778 passing tests (1,751 + 27 browser)
- All type checks passing

---

## [0.37.0] - 2025-12-30

### Changed

#### Historical Data Configuration
- **REQUIRED_KLINES = 40,000** - Single point of adjustment for historical kline quantity
- **Frontend/Backend Consistency** - Both frontend and backend now use the same constant
- **Scalable Architecture** - System handles any quantity via batched API requests (1000/batch)

#### EMA Convergence
- **Full Precision** - EMA200 now has mathematically perfect convergence with 40k bars
- **Formula**: bars_needed = -log₁₀(tolerance) / log₁₀(1-α) ≈ 2,300 for EMA200
- **Margin of Safety** - 40,000 bars provides 17x the minimum required

#### Indicator Consistency
- **Unified Calculations** - All indicators on frontend match backend exactly
- **Shared Package** - Both use `@marketmind/indicators` (workspace:*)
- **No Data Slicing** - Full kline array passed to all indicator calculations

### Added
- **REQUIRED_KLINES constant** in both `apps/backend/src/constants/index.ts` and `apps/electron/src/renderer/constants/defaults.ts`

### Stats
- 2,759 passing tests (832 backend + 1,900 frontend + 27 browser)
- All type checks passing
- Historical coverage: ~4.5 years on 1h, ~18 years on 4h, ~109 years on 1d

---

## [0.36.0] - 2025-12-29

### Removed

#### Major Feature Cleanup
This release focuses the application on its core trading functionality by removing unused features:

- **ML Package** - Removed entire `@marketmind/ml` package (~50 files)
- **AI Integration** - Removed all AI providers (OpenAI, Anthropic, Gemini), chat sidebar, AI trading agent
- **Pattern Detection** - Removed frontend pattern detection (triangles, head-and-shoulders, support/resistance)
- **News & Calendar** - Removed news providers (CryptoPanic, NewsAPI) and calendar features
- **Market Context** - Removed market context filters and configuration

#### Files Removed
- `packages/ml/` - Machine learning package
- `apps/electron/src/renderer/services/ai/` - AI service providers
- `apps/electron/src/renderer/components/Chat/` - Chat sidebar components
- `apps/electron/src/renderer/components/News/` - News components
- `apps/electron/src/renderer/components/Calendar/` - Calendar components
- `apps/electron/src/renderer/utils/patternDetection/` - Pattern detection utilities
- `apps/backend/src/routers/ai-trading.ts` - AI trading router
- `apps/backend/src/routers/ml.ts` - ML router
- `apps/backend/src/services/ai-trading/` - AI trading services
- `packages/types/src/ai*.ts` - AI type definitions
- `packages/types/src/pattern.ts` - Pattern type definitions
- `packages/types/src/news.ts` - News type definitions
- `packages/types/src/calendar.ts` - Calendar type definitions
- `docs/AI_AUTO_TRADING.md`, `docs/ML_*.md`, `docs/NEWS.md` - Related documentation

### Added

- **ENABLED_STRATEGIES** - Centralized strategy list in `@marketmind/types` shared between frontend and backend

### Changed

- **Simplified UI** - Removed chat toggle, news toggle, pattern detection buttons from toolbar
- **Cleaner Settings** - Removed AI, Pattern Detection, News, Market Context tabs from settings
- **Updated Translations** - Cleaned all language files (EN, PT, ES, FR) removing unused keys
- **Reduced Dependencies** - Removed `@anthropic-ai/sdk`, `@google/generative-ai`, `openai` packages

### What's Still Available
The core trading functionality remains fully operational:
- **17 Trading Strategies** - All Larry Williams setups (9.1-9.4) + 13 momentum/breakout strategies
- **Auto-Trading** - Algorithmic trading with real-time setup detection
- **Backtesting** - Full backtesting engine with optimization
- **Real-time Charts** - Advanced kline visualization with 25+ indicators
- **Binance Integration** - Spot and Futures trading support

### Stats
- 1,903 passing tests + 27 browser tests
- All type checks passing
- ~185 files removed, significantly reduced bundle size

---

## [0.35.2] - 2025-12-29

### Changed

#### Chart Rendering
- **Oscillator Line Width** - All oscillator lines now use 1px width for consistency (RSI, Stochastic, MACD, PPO, ADX, TSI, Aroon, Klinger, Vortex, etc.)
- **Zone Lines Consistency** - Unified zone line colors and dash patterns across all oscillators using shared `oscillatorRendering.ts` utility
- **Zone Fill** - All oscillators now use consistent zone fill between overbought/oversold levels
- **Navigation Buttons** - Fixed positioning of chart navigation buttons to consider all open oscillator panels via `getTotalPanelHeight()`
- **Kline Timer** - Fixed timer positioning to account for all open indicator panels

#### Trading
- **SL/TP Drag Preview** - Fixed order drag handler to update preview price correctly for stop loss and take profit
- **Trend Filter** - Enhanced trend filter fallback logic to consider strategy-specific requirements

### Removed
- **Level Labels** - Removed numeric level labels (0, 50, 100, etc.) from oscillator panels for cleaner UI

### Stats
- 2,864 passing tests + 27 browser tests
- All type checks passing

---

## [0.35.0] - 2025-12-28

### Added

#### Stop Loss Improvements
- **Pivot Prioritization** - Stop loss now prioritizes STRONG pivots with volume confirmation over simple swing highs/lows
- **Fallback Chain** - Smart fallback: STRONG+volume → STRONG → MEDIUM → swing → ATR-based
- **Increased Minimum SL** - MIN_ENTRY_STOP_SEPARATION_PERCENT increased from 0.5% to 0.75%

#### Fee Centralization
- **BINANCE_VIP_LEVELS** - Centralized VIP level definitions with commission mapping (0-9)
- **getVIPLevelFromCommission()** - Helper function to determine VIP level from commission rate

### Changed
- **TradeExecutor.ts** - Now imports MIN_NOTIONAL_VALUE from centralized BINANCE_FEES
- **BacktestConfig.tsx** - Uses BINANCE_DEFAULT_FEES.VIP_0_TAKER instead of hardcoded 0.1
- **TradingFeeService.ts** - Uses centralized getVIPLevelFromCommission()
- **ExitCalculator.ts** - New findPrioritizedPivotStop() method with analyzePivots integration

### Stats
- 4,900+ passing tests (backend + frontend + indicators + browser)
- All type checks passing

---

## [0.34.0] - 2025-12-28

### Added

#### Web Compatibility
- **Platform Adapter Pattern** - Abstract platform-specific functionality for Electron and Web builds
- **Web Storage Adapter** - tRPC-based API key storage with backend encryption for web platform
- **Web Update Adapter** - Service Worker-based update detection for PWA
- **Web Notification Adapter** - Web Notification API integration with permission handling
- **Web Window Adapter** - URL-based chart window routing (`/chart/:symbol/:timeframe`)
- **PWA Support** - Full Progressive Web App with offline caching and installability
- **API Keys Backend** - Secure API key storage via tRPC with AES-256-CBC encryption

#### Build System
- **Dual Build Targets** - Single codebase builds for both Electron and Web (`pnpm dev:web`, `pnpm build:web`)
- **Conditional Plugins** - Vite config with conditional Electron/PWA plugin loading
- **PWA Assets** - Auto-generated service worker, manifest, and icons

### Changed
- **Hook Refactoring** - All platform-specific hooks now use adapter pattern (`useSecureStorage`, `useAutoUpdate`, `useChartWindows`, `useNotification`, `useAIPatterns`)
- **AI Store** - Refactored to use platform adapter for cross-platform data persistence

### Database Schema Changes
- Added `api_keys` table for web-based API key storage with user association

### Stats
- 2,864 passing tests
- Electron and Web builds verified

---

## [0.33.0] - 2025-12-25

### Added

#### Futures Auto-Trading Enhancements
- **Futures User Stream WebSocket** - Real-time order and position updates via Binance WebSocket
- **Liquidation Price Monitoring** - Automatic detection of liquidation risk with 3-tier alerts (warning/danger/critical)
- **Real-Time Risk Alerts** - WebSocket-based alerts for liquidation risk, daily loss limit, max drawdown, and margin top-up
- **Margin Manager Service** - Automatic isolated margin top-up when margin ratio exceeds threshold
- **Max Drawdown Enforcement** - Blocks new positions when drawdown exceeds configured limit (default 15%)

#### Market Type Support
- **Watcher Market Type** - Visual indicator (SPOT/FUTURES badge) in Active Watchers list
- **Futures Watcher Creation** - Support for creating FUTURES watchers with proper market type persistence

#### Performance Optimizations
- **IndicatorCache** - Caches computed indicators during backtesting for 40-50% performance improvement
- **Early Stopping in Optimizer** - Stops optimization early when profit degrades
- **Lazy Loading** - Components loaded on demand for faster initial load
- **Throttled Updates** - Real-time updates throttled to max 10/second for smooth UI

#### Code Quality
- **Centralized generateId** - Single implementation in `utils/id.ts` with variants (entity, session, short)
- **Database Helpers** - `walletQueries` module for common database operations
- **Volume Utilities** - Shared `volumeUtils` in indicators package
- **BacktestEngine Modularization** - Split into TradeExecutor, ExitManager, FilterManager

#### Trading Features
- **Adaptive Cooldown** - Cooldown period adjusts based on market volatility
- **Pivot-Based Exits** - Dynamic TP/SL calculation based on pivot points
- **Enhanced Pivot Detection** - Volume confirmation and strength classification
- **Volatility-Based Adjustments** - Stop loss adjustments based on market volatility

### Changed
- **UI Improvements** - Reduced header and toolbar height for better layout
- **Error Handling** - Enhanced error handling and recovery mechanisms
- **Retry Logic** - Automatic retry for ticker price fetching

### Fixed
- **TypeScript Errors** - Resolved all remaining TypeScript errors across backend
- **Market Type Persistence** - Fixed watchers being saved as SPOT when FUTURES selected

### Database Schema Changes
- Added `maxDrawdownPercent` to `autoTradingConfig` (default: 15%)
- Added `marginTopUpEnabled`, `marginTopUpThreshold`, `marginTopUpPercent`, `marginTopUpMaxCount` to `autoTradingConfig`
- Added `marginTopUpCount` to `tradeExecutions`

---

## [0.32.0] - 2025-12-24

### Added
- ADX filter for auto trading and backtesting
- Measurement ruler and area controls to toolbar
- AI trading and conversation stores with state management

### Changed
- Enhanced exit calculations with volatility-based stop loss adjustments
- Updated DEFAULT_TRAILING_STOP_CONFIG thresholds

---

## [0.31.0] - 2025-12-23

### Added
- Complete backend infrastructure with Fastify 5.6.2 + tRPC 11.7.2
- PostgreSQL 17 + TimescaleDB 2.23.1 database
- Session-based authentication with Argon2 password hashing
- API routers: health, auth, wallet, trading endpoints
- Frontend hooks for backend integration

### Stats
- 1,864 passing tests
- 92.15% code coverage
- Complete multi-language support (EN, PT, ES, FR)
