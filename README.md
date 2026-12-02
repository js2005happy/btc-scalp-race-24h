# BTC 24h race bot

TypeScript bot for the make.fun bounty
[Race a BTC trading bot live for 24 hours](https://make.fun/bounty/btc-race-24h-20261201-1800)
(`btc-race-24h-20261201-1800`, bars-replay/v1, cbBTC/USDC, $1,000 paper start).

Strategy: long-only cbBTC, built in $100 slices one per bar until fully
invested; a 10% equity drawdown from the peak exits in $100 slices, and
the bot only buys again once the close is back above its 50-bar EMA.
No filler trades: the 24-hour race needs only 1 filled trade to meet its
guardrail, and the core's 10 scale-in buys already bank that, so extra
pairs would only bleed fees. One order per batch at most, max slippage
100 bps, fully deterministic (only the bars decide the orders).

Local official grade on the published 24-hour dev window: **net PnL
+$28.39, 10 trades, max drawdown 1.94%**, guardrails met.
