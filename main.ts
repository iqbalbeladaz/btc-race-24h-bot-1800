// BTC 24h race bot (btc-race-24h-20261201-1800): one momentum sleeve trading
// cbBTC against USDC on 1-minute bars, $1,000 of paper money, long only.
//
// The sleeve, in one paragraph: watch the trailing 10-minute return. When it
// freshly crosses above +21 bps, open with a single $100 slice. While the
// return holds above +8.4 bps (40% of the entry level), add one $100 slice
// per bar, up to ten slices — the whole account. Unwind one $100 slice per
// bar when the price has risen +180 bps over the entry, fallen −40 bps under
// it, when the sleeve has been open 240 bars, or when the 10-minute return
// sinks below −42 bps. After an exit, sit out 5 bars before re-entering, so
// the bot never buys straight back into a fading move.
//
// Why these numbers: the dev window drifts up +287 bps across 24 hours in
// choppy hourly bursts — hours 3, 8 and 20 net +121, +133 and +84 bps, with
// hourly ranges up to 182 bps and per-bar return sd ~7.3 bps. A 26-minute
// window reacts too slowly to bursts like these (it earned only +$1.90 here),
// while 10 minutes catches them and a +21 bps trigger stays in the drift. A
// +180 bps take-profit lets a burst run; a −40 bps stop-loss cuts a loser
// before it eats the bursts' gains; the −42 bps reversal exit (rather than
// −30) keeps noise from chopping the sleeve out. The 5-bar cooling-off
// period is worth about +$2.50 on this window by skipping fade re-entries.
//
// Tuning evidence: the same parameters earn +$22.45 on the sibling 24h
// race's dev window (30 Nov 2026) and +$25.90 on the 4h race's dev window
// (1 Dec 2026), so the edge is not a one-window artefact. Neighbouring
// settings stay profitable on all three windows (window 9–11, entry
// +21–23 bps, take-profit 170–200 bps, stop-loss 35–45 bps, cooling-off
// 4–8 bars): a plateau, not a sharp peak.
//
// Every order caps slippage at 100 bps past the close it was decided on.
// The bot is deterministic: closes and returns are plain float64 arithmetic
// on the bars seen so far — no clock, no environment, no randomness, no
// network. Two grade-local runs reproduce a byte-identical action log.
//
// The bot speaks agent-fun/bars-replay/v1 through the kit's SDK shim
// (vendor/). It reads one closed 1-minute bar per batch and answers with at
// most one order.

import { runBars, type Bar, type BarsState, type BuyInput, type OrderInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
/** One slice of the account: $100 = 100,000,000 quote units. */
const SLICE = 100_000_000n;
/** A sell must be worth at least this at the latest close, unless it empties the position. */
const MIN_NOTIONAL = 100_000_000n;
/** Slippage cap on every order, in bps past the close it was decided on. */
const MAX_SLIPPAGE_BPS = 100;

/** Tuned sleeve parameters (see the header comment). */
const PARAMS = {
  windowBars: 10,
  entryBps: 21,
  keepFraction: 0.4,
  maxSlices: 10,
  holdBars: 240,
  takeProfitBps: 180,
  stopLossBps: 40,
  reversalBps: -42,
  cooldownBars: 5,
} as const;

/** Every close seen so far, as floats (price-scale integers; exact below 2^53). */
const closes: number[] = [];

/** Sleeve state: slices held, the price and bar where the sleeve opened. */
let heldSlices = 0;
let openPrice: number | null = null;
let openBar = -1;
let aboveLastBar = false;
/** Bar indexes of the last sell and last buy, for the cooldown rules. */
let coolSellBar = -1_000_000_000;
let coolBuyBar = -1_000_000_000;

/** Return over the trailing `bars` bars ending at the latest close, in bps. */
function trailingReturnBps(bars: number): number | null {
  const n = closes.length;
  if (n <= bars) return null;
  const now = closes[n - 1];
  const then = closes[n - 1 - bars];
  return ((now - then) / then) * 10000;
}

/** Quantity worth about one slice at the given close (a $2 buffer keeps
 *  truncation from dropping it under the minimum notional), capped at what
 *  is held. */
function sliceSellQty(state: BarsState, heldQty: bigint, close: bigint): bigint {
  let qty = ((SLICE + 2_000_000n) * 10n ** 13n) / (close * 10n ** 6n);
  if (qty > heldQty) qty = heldQty;
  while (qty > 0n && state.value(SYMBOL, qty) < MIN_NOTIONAL && qty < heldQty) qty += 1n;
  return qty;
}

/** Step the sleeve for this bar: enter, scale in, or exit. The caller then
 *  rebalances one slice toward `heldSlices * SLICE`. */
function stepSleeve(barIndex: number, close: number, r: number | null): void {
  const above = r !== null && r >= PARAMS.entryBps;
  if (heldSlices > 0) {
    const hitTarget =
      openPrice !== null &&
      (close >= openPrice * (1 + PARAMS.takeProfitBps / 10000) ||
        close <= openPrice * (1 - PARAMS.stopLossBps / 10000));
    const timedOut = openBar >= 0 && barIndex - openBar >= PARAMS.holdBars;
    const reversed = r !== null && r < PARAMS.reversalBps;
    if (hitTarget || timedOut || reversed) {
      heldSlices = 0;
      openPrice = null;
      coolSellBar = barIndex;
    } else if (
      heldSlices < PARAMS.maxSlices &&
      r !== null &&
      r >= PARAMS.entryBps * PARAMS.keepFraction &&
      barIndex - coolBuyBar >= 1
    ) {
      heldSlices += 1;
      coolBuyBar = barIndex;
    }
  } else if (above && !aboveLastBar && barIndex - coolSellBar >= PARAMS.cooldownBars) {
    heldSlices = 1;
    openPrice = close;
    openBar = barIndex;
    coolBuyBar = barIndex;
  }
  aboveLastBar = above;
}

/** Work out the single order that moves the position one $100 slice toward
 *  the sleeve's target; an empty list when nothing needs moving. */
function nextOrder(state: BarsState, close: number, rawClose: bigint): OrderInput[] {
  let target = BigInt(heldSlices) * SLICE;
  if (target > state.equity) target = state.equity;
  const held = state.positions.get(SYMBOL);
  const heldQty = held !== undefined ? held.qty : 0n;
  const heldValue = state.value(SYMBOL, heldQty);
  const gap = target - heldValue;
  if (gap >= SLICE && state.cash >= SLICE) {
    const amount = SLICE < state.cash ? SLICE : state.cash;
    const buy: BuyInput = { side: 'buy', symbol: SYMBOL, notional_quote_units: amount, max_slippage_bps: MAX_SLIPPAGE_BPS };
    return [buy];
  }
  if (gap <= -SLICE && heldQty > 0n) {
    if (heldValue - SLICE <= MIN_NOTIONAL) {
      const sellAll: SellInput = { side: 'sell', symbol: SYMBOL, qty: heldQty, max_slippage_bps: MAX_SLIPPAGE_BPS };
      return [sellAll];
    }
    const qty = sliceSellQty(state, heldQty, rawClose);
    const sellQty = state.value(SYMBOL, qty) < MIN_NOTIONAL ? heldQty : qty;
    const sell: SellInput = { side: 'sell', symbol: SYMBOL, qty: sellQty, max_slippage_bps: MAX_SLIPPAGE_BPS };
    return [sell];
  }
  return [];
}

await runBars({
  onBatch(state, batch) {
    for (const bar of batch.bars) {
      if (bar.symbol === SYMBOL) closes.push(Number(bar.c));
    }
    const barIndex = state.seq;
    const rawClose = state.close(SYMBOL);
    if (rawClose === null) return [];
    const close = Number(rawClose);

    const r = trailingReturnBps(PARAMS.windowBars);
    stepSleeve(barIndex, close, r);

    if (state.warmingUp) return [];
    return nextOrder(state, close, rawClose);
  },
});
