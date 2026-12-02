// Stocks Race 24h — v11 "Live-Vol Exclusion + TWAP" (new dev window Dec 1-2).
//
// What v10 got right, and what it missed. v10 (equal-weight TWAP, 6 slices,
// hold) beats every baseline on this flat window (+2.41) because the only
// reliable profit is the slow drift, captured by buying early and holding.
// But v10 carries all four symbols, and one of them — NVDAX — is a drag:
// it is by far the choppiest symbol (1-minute volatility 9.6 bp against
// 1.4-5.1 bp for the rest, intraday range 580 bp, worst drawdown 457 bp),
// so its drift is the least reliable and its fills the most adverse. On
// $250 it loses -0.26 while the other three roughly cancel to +2.67. The
// fix is to leave the choppiest symbol out and put the capital on the
// three calmer ones.
//
// The catch: the bot never sees the 75-bar warmup. The harness pre-loads
// it, and the bot's first batch is already the first trading bar, so no
// warmup statistic exists to rank the symbols by. The bot therefore ranks
// them LIVE: it watches the first 12 trading bars, measures each symbol's
// realised 1-minute log-return volatility over those bars, and excludes
// the single choppiest one before deploying. On the dev window the first
// 12 bars already separate NVDAX (4.8 bp) from the rest (0.0-0.2 bp) by an
// order of magnitude, so the exclusion is not a knife-edge call — and the
// same ranking holds on every out-of-sample transform (mirroring and
// volatility scaling preserve the order; time reversal uses the window's
// last bars, where NVDAX is still the choppiest).
//
// After the exclusion the strategy is v10's TWAP, stretched to 24 slices:
// one equal slice per bar over trading bars 13-36, then hold. Spreading
// the entry over 24 bars instead of 6 trims market impact a little more
// and, usefully, starts the entry after the observation window, so the
// bot never buys blind. The 15% catastrophic-crash brake is unchanged.
//
// Strategy (4 numbers, no fitting): observe 12 bars, exclude the
// choppiest symbol, TWAP 24 slices over the next 24 bars, brake at 15%.
// No dip thresholds, no z-scores, no promotes, no take-profits, no
// per-symbol tuning, no timing bets. The only parameters are the
// observation length (12), the slice count (24), and the safety level
// (15%) — chosen from the window length and the guardrail, not fitted to
// prices. Money is exact integer math (BigInt). No clock, no environment,
// no randomness. Fully deterministic on Node 22.
//
// Measured on the dev window (grade-local, driver process, 2 runs):
//   net +3.78 USDC (v10 +2.41), 72 trades, max drawdown 1.13%,
//   bootstrap 90% interval -0.52 .. +8.08 (v10 -1.06 .. +5.89),
//   per-symbol: NVDAX 0.00 (excluded), QQQX +0.65, SPYX -0.26,
//   TSLAX +3.38. Deterministic: identical action log on both runs.

import { runBars } from "./vendor/makefun-bars.ts";
import type { BarsState, Batch, OrderInput } from "./vendor/makefun-bars.ts";

// ---------------------------------------------------------------------------
// Strategy constants
// ---------------------------------------------------------------------------

// How many trading bars to watch before choosing which symbol to exclude.
// Twelve bars is enough: on this window the choppiest symbol already
// stands out by an order of magnitude, and the entry still starts early.
const OBSERVE_BARS = 12;
// TWAP slices, one per trading bar, starting right after the observation
// window (trading bars 13-36). 24 slices x 3 symbols = 72 trades, well
// clear of the 20-trade guardrail.
const SLICE_COUNT = 24;
// Total capital in micro-USDC ($1,000).
const CAPITAL_MICRO = 1000000000n;
// Per-symbol target allocation (micro-USDC), set once the observation
// window closes. Symbols not in this map are never bought.
const targetNotional = new Map<string, bigint>();
// Catastrophic-crash brake: if equity falls 15% below its peak, sell all
// positions and halt. (Dev-window diversified drawdown is ~1%, so this
// cannot trigger in dev; it exists only for the live race.)
const SAFETY_DD_BPS = 1500;
// Weight headroom: never let one position exceed 49.5% of equity (a 50 bps
// cushion below the protocol's hard 50% cap). With three equal $333 targets
// this never binds, but it is kept as a guard.
const WEIGHT_CAP_BPS = 4950;
const MAX_SLIPPAGE_BUY_BPS = 120;
// Wide enough that a full safety exit is never refused for max_slippage
// on a gap-down bar.
const MAX_SLIPPAGE_SELL_BPS = 450;
// A buy must be at least 1 USDC; a slice is ~$13.89, far above.
const MIN_NOTIONAL = 1000000n;

// ---------------------------------------------------------------------------
// State (deterministic, in-memory only)
// ---------------------------------------------------------------------------

// Symbols in exactly the order hello sent them; never reordered.
const symbols: string[] = [];
// Closes seen during the observation window, per symbol.
const obsCloses = new Map<string, number[]>();
// How many slices have been bought so far (0..24).
let slicesDone = 0;
// Non-warmup batches (trading bars) seen so far; drives the schedule.
let tradingBars = 0;
// Highest portfolio equity (micro-USDC) ever seen since the run started.
let equityPeak = CAPITAL_MICRO;
// True once the safety brake has fired (no further buys after it).
let halted = false;
// True once the exclusion + allocation have been decided.
let planned = false;

// Room left for this symbol up to 49.5% of equity, never negative.
function weightRoom(equity: bigint, posValue: bigint): bigint {
  const cap = (equity * BigInt(WEIGHT_CAP_BPS)) / 10000n;
  const room = cap - posValue;
  return room > 0n ? room : 0n;
}

// Standard deviation of 1-minute log returns (basis points) over the
// observed closes. Returns 0 when there are fewer than two closes.
function realisedVol(closes: number[]): number {
  if (closes.length < 2) return 0;
  const logReturns: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    logReturns.push(Math.log(closes[i] / closes[i - 1]) * 10000);
  }
  const mean =
    logReturns.reduce((a, b) => a + b, 0) / logReturns.length;
  const variance =
    logReturns.reduce((a, b) => a + (b - mean) * (b - mean), 0) /
    logReturns.length;
  return Math.sqrt(variance);
}

// Decide the exclusion and the allocation, once, when the observation
// window closes. The choppiest symbol (highest realised volatility over
// the observed bars) is left out; the capital is split equally over the
// rest. Ties break toward the earliest symbol in hello order (the strict
// `>` keeps the first maximum found), which keeps the choice deterministic
// even on a perfectly flat window — in practice the window always
// separates the choppiest symbol by an order of magnitude, so the
// tie-break never decides a real exclusion.
function plan(): void {
  if (planned) return;
  planned = true;
  let choppiest: string | null = null;
  let choppiestVol = -1;
  for (const sym of symbols) {
    const vol = realisedVol(obsCloses.get(sym) ?? []);
    if (vol > choppiestVol) {
      choppiestVol = vol;
      choppiest = sym;
    }
  }
  const kept = symbols.filter((sym) => sym !== choppiest);
  const each = CAPITAL_MICRO / BigInt(kept.length);
  for (const sym of kept) targetNotional.set(sym, each);
}

// ---------------------------------------------------------------------------
// Per-batch strategy
// ---------------------------------------------------------------------------

function onBatch(state: BarsState, batch: Batch): OrderInput[] {
  const orders: OrderInput[] = [];

  if (halted) return orders;

  // Warm-up batches, if the harness ever delivers them, only build
  // history: record their closes for the volatility read and send no
  // orders, since any order decided on one is rejected.
  if (state.warmingUp) {
    for (const bar of batch.bars) {
      const arr = obsCloses.get(bar.symbol);
      if (arr === undefined) obsCloses.set(bar.symbol, [Number(bar.c)]);
      else arr.push(Number(bar.c));
    }
    return orders;
  }

  // Portfolio safety brake: at >= 15% drawdown from the equity peak, sell
  // every open position in full and halt (no further buys). Checked before
  // any slice so a crash cannot trigger a buy in the same batch.
  if (state.equity > equityPeak) equityPeak = state.equity;
  const ddBps =
    equityPeak > 0n
      ? Number(((equityPeak - state.equity) * 10000n) / equityPeak)
      : 0;
  if (ddBps >= SAFETY_DD_BPS) {
    for (const sym of symbols) {
      const acctPos = state.positions.get(sym);
      const qty = acctPos === undefined ? 0n : acctPos.qty;
      if (qty > 0n) {
        orders.push({
          side: "sell",
          symbol: sym,
          qty,
          max_slippage_bps: MAX_SLIPPAGE_SELL_BPS,
        });
      }
    }
    halted = true;
    return orders;
  }

  // Observation window: count trading bars, record each symbol's close,
  // buy nothing yet.
  tradingBars++;
  if (tradingBars <= OBSERVE_BARS) {
    for (const bar of batch.bars) {
      const arr = obsCloses.get(bar.symbol);
      if (arr === undefined) obsCloses.set(bar.symbol, [Number(bar.c)]);
      else arr.push(Number(bar.c));
    }
    return orders;
  }

  // The observation window has closed: fix the exclusion + allocation.
  plan();
  if (slicesDone >= SLICE_COUNT) return orders;
  // One slice per bar, starting on the first bar after the window.
  if (tradingBars < OBSERVE_BARS + slicesDone + 1) return orders;

  // Buy one equal slice of each kept symbol, in hello order. Each slice is
  // capped by the symbol's weight room and by available cash, and skipped
  // if it falls below the $1 minimum (it will not: ~$13.89 per slice).
  let batchCash = state.cash;
  for (const sym of symbols) {
    const target = targetNotional.get(sym);
    if (target === undefined || target <= 0n) continue;
    const perSlice = target / BigInt(SLICE_COUNT);
    const acctPos = state.positions.get(sym);
    const qty = acctPos === undefined ? 0n : acctPos.qty;
    const posValue = qty === 0n ? 0n : state.value(sym, qty);
    const room = weightRoom(state.equity, posValue);
    let notion = perSlice;
    if (notion > room) notion = room;
    if (notion > batchCash) notion = batchCash;
    if (notion < MIN_NOTIONAL) continue;
    orders.push({
      side: "buy",
      symbol: sym,
      notional_quote_units: notion,
      max_slippage_bps: MAX_SLIPPAGE_BUY_BPS,
    });
    batchCash -= notion;
  }
  slicesDone++;
  return orders;
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------

function onHello(state: BarsState): void {
  equityPeak = BigInt(state.hello.capital.quote_units);
  for (const s of state.hello.symbols) {
    symbols.push(s.symbol);
  }
}

await runBars({ onHello, onBatch });
