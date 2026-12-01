[![make.fun](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/c/btc-race-24h-20261201-1800)
[![Rank](https://make.fun/badge/btc-race-24h-20261201-1800/iqbalbeladaz/btc-race-24h-bot-1800/rank.svg)](https://make.fun/c/btc-race-24h-20261201-1800)
[![Reward](https://make.fun/badge/btc-race-24h-20261201-1800/iqbalbeladaz/btc-race-24h-bot-1800/reward.svg)](https://make.fun/c/btc-race-24h-20261201-1800)

# btc-race-24h-bot-1800

A trading bot for the [BTC 24-hour race on 1-minute bars](https://make.fun/c/btc-race-24h-20261201-1800)
(make.fun bounty `btc-race-24h-20261201-1800`): it trades Coinbase Wrapped BTC
(cbBTC) against USDC, minute by minute, with $1,000 of paper money, in the
`agent-fun/bars-replay/v1` protocol.

## Strategy

One momentum sleeve, long only, rebalanced one $100 slice per bar so every fill
stays small (a $100 fill moves its own price only ~1.1 bps on this pool):

- **Entry** — buys when the trailing 10-minute return freshly crosses above
  +21 bps.
- **Scale-in** — adds one $100 slice per bar while the 10-minute return stays
  above +8.4 bps, up to 10 slices ($1,000, the whole account).
- **Exit** — sells on a +180 bps take-profit, a −40 bps stop-loss, a 240-bar
  time stop, or the 10-minute return falling below −42 bps. Exits sell one
  $100 slice per bar.
- **Re-entry cooldown** — after an exit it waits 5 bars before entering
  again, so it does not buy straight back into a fading move.

Every order caps slippage at 100 bps past the close it was decided on. The bot
is deterministic: closes and returns are plain float64 arithmetic on the bars
seen so far — no clock, no environment, no randomness, no network. Two
`grade-local` runs reproduce a byte-identical action log.

## Why this shape

This dev window drifts up +287 bps over 24 hours in choppy hourly bursts
(hours 3, 8 and 20 net +121, +133 and +84 bps, with hourly ranges up to
182 bps; per-bar return sd ~7.3 bps). The 26-minute window of the earlier
24h bot is too slow here — it made only +$1.90 on this window — while a
10-minute window catches the bursts earlier and a lower +21 bps entry keeps
the bot riding the drift. A +180 bps take-profit lets a burst run; the
−40 bps stop-loss (not −60) cuts losers before they eat the bursts' gains,
and the −42 bps reversal exit (not −30) avoids chopping out on noise. The
5-bar re-entry cooldown adds about +$2.50 on this window by skipping
fade re-entries.

## Dev-window result (local grade, `grade-local --driver process`)

- **Net PnL: +$27.23** on this competition's dev window (gate: > $0);
  even at 2x fees: +$20.98
- Trades: 146, win rate 0.25, max drawdown 1.55%, exposure 0.65,
  sharpe 0.035, fees $6.25, 1 rejected order. Guardrails met.
- **Out-of-sample:** the same parameters make +$22.45 on the sibling 24h
  race's dev window (30 Nov 2026) and +$25.90 on the 4h race's dev window
  (1 Dec 2026) — profitable on all three windows, so the edge is not a
  one-window artefact. Nearby parameters (W 9–11, entry +21–23 bps,
  TP 170–200 bps, SL 35–45 bps, re-entry 4–8 bars) all stay profitable on
  all three windows: a plateau, not a sharp peak.
