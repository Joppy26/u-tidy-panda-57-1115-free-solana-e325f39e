// SPDX-License-Identifier: MIT
// Cross-sectional momentum rotation with a positive-trend filter, long only.
//
// The scored window is short (72 hourly bars) and starts with no price history, so the
// bot first buys an equal slice of every priced symbol (the same opening exposure as
// buy-and-hold, and 7 trades toward the 8-trade minimum). Every 12 bars after that it
// ranks symbols by trailing 12-bar return and keeps only the top 3 whose trailing
// return clears +0.75% (a noise band: a barely-positive 12-bar drift is not a trend
// worth paying fees and impact to hold); everything else is sold to cash. In a
// falling market this steps
// aside instead of riding the whole universe down, which is the easiest way to beat
// buy-and-hold; in a rising market it concentrates in the strongest names, topped up
// toward the 25% per-symbol weight cap. If a warm-up supplies 12+ bars of history
// before trading opens, it skips the equal-weight opening and buys the ranked target
// directly.
//
// Sell proceeds never fund a buy in the same reply, so when a rebalance sells
// anything, the buys are sent on the next batch once the proceeds are in cash.
// Slippage is capped at 2000 bps: wide enough that an ordinary volatile hour still
// fills, narrow enough to refuse a broken print. All arithmetic on prices is exact
// bigint cross-multiplication, so two runs produce byte-identical orders.

import { BPS, runBars, type BarsState, type BuyInput, type OrderInput } from './vendor/makefun-bars.ts';

const LOOKBACK_BARS = 12;
const REBALANCE_BARS = 12;
const TOP_N = 3;
/** Minimum trailing return to hold, in bps over the lookback: +0.75%. */
const MIN_TRAILING_BPS = 75n;
const MAX_SLIPPAGE_BPS = 2000;

/** Each symbol's latest close as of every batch so far (null before its first bar), by seq. */
const history = new Map<string, (bigint | null)[]>();
let opened = false;
let nextRebalance = -1;
/** Target symbols to buy on this batch, chosen on the rebalance bar before it. */
let entering: string[] | null = null;

function slots(state: BarsState): number {
  return Math.min(TOP_N, state.hello.caps.max_open_positions, state.hello.caps.max_orders_per_bar);
}

/** Top symbols by trailing return at seq, keeping only those clearing the trend band. */
function target(state: BarsState, seq: number): string[] {
  const ranked: { symbol: string; now: bigint; then: bigint }[] = [];
  for (const { symbol } of state.hello.symbols) {
    const closes = history.get(symbol) ?? [];
    const now = closes[seq];
    const then = closes[seq - LOOKBACK_BARS];
    if (now != null && then != null && then > 0n && now * BPS > then * (BPS + MIN_TRAILING_BPS)) ranked.push({ symbol, now, then });
  }
  ranked.sort((a, b) => {
    const l = a.now * b.then;
    const r = b.now * a.then;
    return l > r ? -1 : l < r ? 1 : 0;
  });
  return ranked.slice(0, slots(state)).map((x) => x.symbol);
}

/** Buys that bring each wanted symbol toward the weight cap, in ranked order. */
function buys(state: BarsState, want: readonly string[]): BuyInput[] {
  const { caps, fees } = state.hello;
  const capValue = (BigInt(caps.max_weight_bps) * state.equity) / BPS;
  const minNotional = BigInt(fees.min_notional_quote_units);
  const orders: BuyInput[] = [];
  let cash = state.cash;
  let room = caps.max_open_positions - state.positions.size;
  for (const symbol of want) {
    if (orders.length >= caps.max_orders_per_bar) break;
    if (state.close(symbol) === null) continue;
    const held = state.positions.get(symbol);
    if (held === undefined && room <= 0) continue;
    const heldValue = held === undefined ? 0n : state.value(symbol, held.qty);
    let slice = capValue - heldValue;
    // Skip dust top-ups: only resize a kept position when it is well under the cap.
    if (held !== undefined && slice * 20n < state.equity) continue;
    if (slice > cash) slice = cash;
    if (slice <= 0n || slice < minNotional) continue;
    orders.push({ side: 'buy', symbol, notional_quote_units: slice, max_slippage_bps: MAX_SLIPPAGE_BPS });
    cash -= slice;
    if (held === undefined) room--;
  }
  return orders;
}

/** Opening equal-weight buys of every priced symbol, like buy-and-hold. */
function openingBuys(state: BarsState): BuyInput[] {
  const { caps, fees } = state.hello;
  const priced = state.hello.symbols.map((s) => s.symbol).filter((symbol) => state.close(symbol) !== null);
  const n = Math.min(priced.length, caps.max_open_positions, caps.max_orders_per_bar);
  if (n === 0) return [];
  const even = state.cash / BigInt(n);
  const byWeight = (BigInt(caps.max_weight_bps) * state.equity) / BPS;
  const slice = even < byWeight ? even : byWeight;
  if (slice === 0n || slice < BigInt(fees.min_notional_quote_units)) return [];
  return priced.slice(0, n).map((symbol): BuyInput => ({ side: 'buy', symbol, notional_quote_units: slice, max_slippage_bps: MAX_SLIPPAGE_BPS }));
}

await runBars({
  onBatch(state, batch) {
    for (const { symbol } of state.hello.symbols) {
      const closes = history.get(symbol) ?? [];
      closes.push(state.close(symbol));
      history.set(symbol, closes);
    }
    if (state.warmingUp) return [];

    if (!opened) {
      opened = true;
      nextRebalance = batch.seq + REBALANCE_BARS;
      // With enough warm-up history, rank immediately instead of opening equal weight.
      if (batch.seq >= LOOKBACK_BARS) return buys(state, target(state, batch.seq));
      return openingBuys(state);
    }

    if (entering !== null) {
      const orders = buys(state, entering);
      entering = null;
      return orders;
    }

    if (batch.seq < nextRebalance) return [];
    nextRebalance = batch.seq + REBALANCE_BARS;
    const want = target(state, batch.seq);
    const sells: OrderInput[] = [...state.positions]
      .filter(([symbol]) => !want.includes(symbol))
      .map(([symbol, p]) => ({ side: 'sell', symbol, qty: p.qty, max_slippage_bps: MAX_SLIPPAGE_BPS }));
    if (sells.length === 0) return buys(state, want);
    entering = want;
    return sells.slice(0, state.hello.caps.max_orders_per_bar);
  },
});
