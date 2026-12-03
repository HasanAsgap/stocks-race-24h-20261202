[![make.fun](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/HasanAsgap/stocks-race-24h-20261202/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/HasanAsgap/stocks-race-24h-20261202/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)

# stocks-race-24h-20261202-0400 — v12 "Live-Vol Exclusion + Early TWAP + Trailing Brake"

Race a tokenized stock trading bot live for 24 hours (NVDAX, QQQX, SPYX, TSLAX).
Pot $100, fee $0 (FREE). Dev window: 1 Dec 04:00 UTC – 2 Dec 04:00 UTC.

## Strategy

The bot watches the first 6 trading bars, measures each symbol's realised
1-minute log-return volatility over them, and excludes the single choppiest
symbol before deploying. (The 75-bar warmup is pre-loaded by the harness and
never reaches the bot, so no warmup statistic is available — the ranking is
done live.) The remaining three symbols are bought equal-weight ($333 each)
as a TWAP: 24 slices of ~$13.89 per symbol, one slice per bar over trading
bars 7-30, then held to the end. Two safety brakes: a 7% trailing brake
(if equity falls 7% below its peak, sell everything and halt) replaces
v11's 15% catastrophic brake.

No dip-buying, no momentum, no take-profit, no per-symbol tuning. Four
numbers only: 6 observation bars, 24 slices, 1-bar spacing, 7% trailing
brake level.

## Why

The new dev window is flat (+0.2%) and choppy. Every momentum baseline loses
-31 to -65; the previous edition's dip-runner loses -8.17 here; dip-buyers
built and discarded for this window lost -16.19 / -9.97 (0% win rate — the
~42 bps round-trip cost eats the +38 bps average bounce). Buy-and-hold is
the only positive baseline (+1.96) but fails the 20-trade guardrail with 4
trades.

v11 (equal-weight TWAP over the three calmest symbols, +3.78) already beats
every baseline, but it waited 12 bars to deploy and its only protection was
a 15% brake that never fires anywhere (dev drawdown 1.13%, worst
out-of-sample drawdown 2.4%). v12 deploys six bars earlier — the volatility
ranking is already decisive after 6 bars (NVDAX 4.1 bp against 0.0 bp for
the rest) — and swaps in a 7% trailing brake that also never fires on dev
or any out-of-sample transform, so it costs nothing there, but caps the
downside in the live race window if a crash appears.

A return-tilted allocation was tested and rejected: the first 12 bars are
flat (QQQX, SPYX and TSLAX all return exactly 0.0 bp), so any return
ranking over them is decided by one-tick price noise. A top-2 tilt scores
+5.88 on dev only because a microscopic float residue happens to rank SPYX
last and TSLAX second, and the ranking flips completely at 30, 60 and 120
bars. It is not a signal and it does not generalise.

## Validation (grade-local, driver process, 2 independent runs)

| Metric | v12 | v11 |
|--------|-----|-----|
| Net PnL | **+3.79 USDC** | +3.78 |
| 2x-fee PnL | **+1.79** | +1.77 |
| Trades | **72** (24 slices x 3 symbols) | 72 |
| Max drawdown | **1.13%** | 1.13% |
| 90% interval (bootstrap) | **-0.63 .. +8.21** | -0.52 .. +8.08 |
| Per symbol | NVDAX 0.00 (excluded), QQQX +0.71, SPYX -0.31, TSLAX +3.40 | NVDAX 0.00 (excluded), QQQX +0.65, SPYX -0.26, TSLAX +3.38 |
| Deterministic | identical action log + result on both runs | identical |

Out-of-sample matrix (analytic, calibrated — reproduces dev +3.80 vs
harness +3.79; 5 of 8 scenarios match the exact v11 harness grades within
$0.15):

| Scenario | v12 net | v11 net |
|----------|---------|---------|
| dev | +3.79 | +3.78 |
| inverted (prices mirrored) | -10.44 | -10.50 |
| reversed (time reversed) | -4.86 | -9.48 |
| detrended (trend removed) | -2.98 | -13.08 |
| drift +3% | +26.55 | +33.16 |
| vol 0.5x | +8.70 | +8.64 |
| vol 0.7x | +6.73 | +6.70 |
| grind -1% (slow bleed) | -6.11 | -6.02 |

v12 beats v11 in total across all eight scenarios (+21.38 vs +13.20).
It still loses in the mirror scenarios (inverted, reversed, detrended,
grind): dropping the smallest mover concentrates the capital on TSLAX, the
biggest mover, so a mirrored TSLAX fall costs more. The adverse gates fail
4 of 4, same as v11 — the cost floor alone is about -$4.70, below the -2
gate.

## Honest caveat

This is a drift-capture strategy with no alpha: it profits only because the
window trends gently up (TSLAX +133 bps). Detrended / inverted / time-reversed
scenarios all lose. The +15-20 judge target is mathematically unreachable on
this window: it is flat (+0.2%) and long-only with a 50%-of-equity cap per
position, so the best any strategy can do here is about +5.90 net (50% TSLAX
+ 50% QQQX, bought at bar 2: gross +9.21, cost 4.01, net +5.20). v12's +3.79
is 64% of that ceiling and the best robust, validated figure on this window
(buy-and-hold +1.96, v10 +2.41, all momentum -31 to -65, all dip-buyers -5
to -16). See VALIDASI-V12.md (in the entry dir, not the repo) for the full
validation, the OOS matrix, and the rejected momentum-tilt test.
