// BTC trading bot for make.fun btc-race-24h-20261201-1800 (24-hour race).
//
// Strategy, in plain terms (hello, batch, orders, bar):
// - Core is long cbBTC, built in $100 slices, one slice per bar, until the
//   $1,000 is fully invested. A $100 slice pays far less price impact than a
//   $1,000 order, and each slice is a filled order the race counts.
// - The core stays long unless equity falls 10% from its peak: then it sells
//   $100 a bar until flat, and only buys again when the close is back above
//   its 50-bar EMA. The stop is wider than the 4-hour race's 5% because a
//   24-hour window swings more: a 5% stop would fire on ordinary noise and
//   strand the bot in cash while the market recovers. 10% is still far
//   inside the race guardrail of 25% maximum drawdown.
// - Dip filter: a new slice is never bought on a bar that just fell more
//   than 1% in one minute, so the scale-in does not buy the top of a crash.
//   It only delays buys by a bar, never blocks them, so the guardrail trade
//   count is unaffected.
// - No filler trades. The 24-hour race needs only 1 filled trade to meet
//   its guardrail, and the core's 10 scale-in buys already bank that. A
//   filler pair (sell a slice, buy it back a bar later) costs about $0.26
//   in fees and slippage and loses money outright in a steady trend, so
//   over 1,440 bars it would only bleed. The bot trades only when the
//   core or the stop says so.
// - No shorts, no leverage, one order per batch at most, max slippage
//   100 bps, deterministic: only the bars the harness sends decide the
//   orders, never the clock, the environment or a random draw.
//
// Written in TypeScript because this machine has Node 22+ but no
// Python 3.13, so the kit's local grader can run it here; the server
// runs it the same way, as node /bot/main.ts.

import { runBars, type BarsState, type Batch, type OrderInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const SLICE = 100_000_000n; // $100 in quote units (USDC, 6 decimals)
const MAX_SLIPPAGE_BPS = 100; // 1% past the latest close
const STOP_BPS = 1000n; // 10% equity drawdown from peak -> exit in slices

// Mutable run state, rebuilt from the bars the harness sends, in order.
let ema50: number | null = null; // EMA(50) of closes, float
let peakEquity = 0n; // highest equity seen, quote units
let stopped = false; // drawdown stop fired, waiting to re-enter
let closesSeen = 0;
let prevClose: bigint | null = null; // previous bar's close, for the dip filter

function sellQty(state: BarsState, valueUnits: bigint): bigint {
  const close = state.close(SYMBOL);
  if (close === null) return 0n;
  // value = qty * close * 10**quote_scale // 10**(qty_scale + price_scale)
  // qty_scale 8, price_scale 5, quote_scale 6 for this competition.
  return (valueUnits * 10n ** 13n) / (close * 10n ** 6n);
}

function buy(state: BarsState): OrderInput {
  const spend = state.cash < SLICE ? state.cash : SLICE;
  return { side: 'buy', symbol: SYMBOL, notional_quote_units: spend, max_slippage_bps: MAX_SLIPPAGE_BPS };
}

await runBars({
  onBatch(state, batch: Batch): OrderInput[] {
    if (state.warmingUp) return [];
    const bar = state.latest.get(SYMBOL);
    if (bar === undefined) return [];
    const close = BigInt(bar.c);
    closesSeen += 1;
    // Dip filter: never buy a new slice on a bar that just fell more than
    // 1% in one minute. Catching a falling knife bar by bar is how a
    // scale-in buys the top of a crash; waiting one bar costs nothing in a
    // steady market and keeps the early slices out of a sharp drop. The
    // filter only delays buys, it never blocks them outright, so the bot
    // still banks its scale-in trades for the race guardrail.
    const sharpDrop = prevClose !== null && close * 100n < prevClose * 99n;
    prevClose = close;
    if (ema50 === null) ema50 = Number(close);
    else ema50 += (2 / 51) * (Number(close) - ema50);
    if (state.equity > peakEquity) peakEquity = state.equity;
    const held = state.positions.get(SYMBOL);
    const heldQty = held === undefined ? 0n : held.qty;
    const heldValue = heldQty === 0n ? 0n : state.value(SYMBOL, heldQty);
    // Drawdown stop: exit in $100 slices while equity is 10% under its peak.
    if (heldQty > 0n && peakEquity > 0n && state.equity * 10000n <= peakEquity * (10000n - STOP_BPS)) {
      stopped = true;
    }
    if (stopped) {
      if (heldQty > 0n) {
        return [{ side: 'sell', symbol: SYMBOL, qty: heldValue <= SLICE ? heldQty : sellQty(state, SLICE), max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
      // Flat: re-enter only when the close is back above the 50-bar EMA.
      if (closesSeen >= 50 && ema50 !== null && Number(close) > ema50 && state.cash >= SLICE) {
        stopped = false;
        peakEquity = state.equity;
        return [buy(state)];
      }
      return [];
    }
    // Core scale-in: one $100 slice per bar until fully invested,
    // skipping bars that just fell more than 1% in a minute.
    if (state.cash >= SLICE && !sharpDrop) return [buy(state)];
    return [];
  },
});
