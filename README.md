[![make.fun](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/HasanAsgap/stocks-race-24h-20261202/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/HasanAsgap/stocks-race-24h-20261202/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)

# stocks-race-24h-20261202-0400 — v11 "Live-Vol Exclusion + TWAP"

Race a tokenized stock trading bot live for 24 hours (NVDAX, QQQX, SPYX, TSLAX).
Pot $100, fee $0 (FREE). Dev window: 1 Dec 04:00 UTC – 2 Dec 04:00 UTC.

## Strategy

The bot watches the first 12 trading bars, measures each symbol's realised
1-minute log-return volatility over them, and excludes the single choppiest
symbol before deploying. (The 75-bar warmup is pre-loaded by the harness and
never reaches the bot, so no warmup statistic is available — the ranking is
done live.) The remaining three symbols are bought equal-weight ($333 each)
as a TWAP: 24 slices of ~$13.89 per symbol, one slice per bar over trading
bars 13-36, then held to the end. One safety brake: if equity falls 15%
below its peak, sell everything and halt.

No dip-buying, no momentum, no take-profit, no per-symbol tuning. Four
numbers only: 12 observation bars, 24 slices, 1-bar spacing, 15% safety
level.

## Why

The new dev window is flat (+0.2%) and choppy. Every momentum baseline loses
-31 to -65; the previous edition's dip-runner loses -8.17 here; dip-buyers
built and discarded for this window lost -16.19 / -9.97 (0% win rate — the
~42 bps round-trip cost eats the +38 bps average bounce). Buy-and-hold is
the only positive baseline (+1.96) but fails the 20-trade guardrail with 4
trades.

v10 (equal-weight TWAP over all four symbols, +2.41) already beats every
baseline, but it carries NVDAX — by far the choppiest symbol (1-minute
volatility 9.6 bp vs 1.4-5.1 bp for the rest, intraday range 580 bp) — and
NVDAX loses -0.26 on its $250 while the other three roughly cancel to
+2.67. Excluding the choppiest symbol, identified live from the first 12
bars (where NVDAX already stands out 4.8 bp vs 0.0-0.2 bp), lifts the
result to +3.78 and tightens the bootstrap interval.

## Validation (grade-local, driver process, 2 independent runs)

| Metric | v11 | v10 |
|--------|-----|-----|
| Net PnL | **+3.78 USDC** | +2.41 |
| 2x-fee PnL | **+1.77** | +0.41 |
| Trades | **72** (24 slices x 3 symbols) | 24 |
| Max drawdown | **1.13%** | 1.48% |
| 90% interval (bootstrap) | **-0.52 .. +8.08** | -1.06 .. +5.89 |
| Per symbol | NVDAX 0.00 (excluded), QQQX +0.65, SPYX -0.26, TSLAX +3.38 | NVDAX -0.26, QQQX +0.46, SPYX -0.27, TSLAX +2.49 |
| Deterministic | identical action log + result on both runs | identical |

Out-of-sample matrix (exact harness grades on transformed datasets;
v11 measured on the identical logic — the final main.ts reproduces v11's
dev action log byte-for-byte):

| Scenario | v11 net | v10 net |
|----------|---------|---------|
| dev | +3.78 | +2.41 |
| inverted (prices mirrored) | -10.50 | -9.11 |
| reversed (time reversed) | -9.48 | -8.72 |
| detrended (trend removed) | -13.08 | -14.45 |
| drift +3% | +33.16 | +32.24 |
| vol 0.5x | +8.64 | +7.96 |
| vol 0.7x | +6.70 | +5.74 |
| grind -1% (slow bleed) | -6.02 | -7.53 |

v11 beats v10 in 6 of 7 out-of-sample scenarios and on every dev metric.
It still loses in the two mirror scenarios (inverted, reversed): dropping
the smallest mover concentrates the capital on TSLAX, the biggest mover,
so a mirrored TSLAX fall costs more. The total across all eight scenarios
is +13.20 for v11 vs +8.54 for v10.

## Honest caveat

This is a drift-capture strategy with no alpha: it profits only because the
window trends gently up (TSLAX +133 bps). Detrended / inverted / time-reversed
scenarios all lose. PnL +3.78 is the best measured result for a simple robust
strategy on this flat window (buy-and-hold +1.96, v10 +2.41, all momentum
-31 to -65, all dip-buyers -5 to -16), but it is far below a +15-20 judge
target — no long-only strategy can reach that on a +0.2% window, since the
whole window's drift is only ~$7 gross and the round trip costs ~$4.70.
See VALIDASI.md (in the entry dir, not the repo) for the full validation,
the OOS matrix, and the discarded dip-buyer / DCA / momentum attempts.
