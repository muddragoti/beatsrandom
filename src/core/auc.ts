import type { AucResult } from "./types.js";
import { Z95, twoSidedP } from "./math.js";

/** Midranks (1-based): tied values share the average of the ranks they cover. */
export function midranks(x: ArrayLike<number>): Float64Array {
  const n = x.length;
  const order = Uint32Array.from({ length: n }, (_, i) => i).sort((a, b) => x[a]! - x[b]!);
  const out = new Float64Array(n);
  let i = 0;
  while (i < n) {
    let j = i + 1;
    while (j < n && x[order[j]!]! === x[order[i]!]!) j++;
    const r = (i + j + 1) / 2;
    for (let k = i; k < j; k++) out[order[k]!] = r;
    i = j;
  }
  return out;
}

export interface Placements {
  auc: number;
  win: Float64Array;
  loss: Float64Array;
}

/**
 * DeLong structural components by the midrank method of Sun and Xu (2014), O(n log n).
 * `win[i]` is the share of losses that win i outranks (ties count half); `loss[j]` the share of wins that outrank loss j.
 */
export function placements(score: ArrayLike<number>, won: ArrayLike<number>): Placements {
  const pos: number[] = [],
    neg: number[] = [];
  for (let i = 0; i < score.length; i++) (won[i] ? pos : neg).push(score[i]!);
  const m = pos.length,
    n = neg.length;
  const all = midranks(pos.concat(neg));
  const rp = midranks(pos),
    rn = midranks(neg);
  const win = new Float64Array(m),
    loss = new Float64Array(n);
  let sum = 0;
  for (let i = 0; i < m; i++) {
    win[i] = (all[i]! - rp[i]!) / n;
    sum += win[i]!;
  }
  for (let j = 0; j < n; j++) loss[j] = 1 - (all[m + j]! - rn[j]!) / m;
  return { auc: m && n ? sum / m : NaN, win, loss };
}

function covariance(a: Float64Array, b: Float64Array): number {
  const n = a.length;
  if (n < 2) return 0;
  let ma = 0,
    mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i]!;
    mb += b[i]!;
  }
  ma /= n;
  mb /= n;
  let s = 0;
  for (let i = 0; i < n; i++) s += (a[i]! - ma) * (b[i]! - mb);
  return s / (n - 1);
}

/**
 * AUC with a 95% DeLong interval, built on the logit scale so it stays inside 0 to 1.
 * When wins and losses separate perfectly the DeLong variance is zero, which would claim certainty.
 * There the open end falls back to the rule of three on the smaller group.
 */
export function auc(score: ArrayLike<number>, won: ArrayLike<number>): AucResult {
  const p = placements(score, won);
  const wins = p.win.length,
    losses = p.loss.length;
  const variance =
    covariance(p.win, p.win) / Math.max(1, wins) + covariance(p.loss, p.loss) / Math.max(1, losses);
  const se = Math.sqrt(variance);
  const a = p.auc;
  const base = { auc: a, se, wins, losses };
  if (!(a > 0 && a < 1)) {
    const slack = Math.min(1, 3 / Math.max(1, Math.min(wins, losses)));
    return a >= 1 ? { ...base, low: 1 - slack, high: 1 } : { ...base, low: 0, high: slack };
  }
  const logit = Math.log(a / (1 - a));
  const half = (Z95 * se) / (a * (1 - a));
  const inv = (x: number) => 1 / (1 + Math.exp(-x));
  return { ...base, low: inv(logit - half), high: inv(logit + half) };
}

export interface PairedResult {
  difference: number;
  low: number;
  high: number;
  pValue: number;
}

/** DeLong's test for two scores measured on the same leads. Difference is `b` minus `a`. */
export function comparePaired(
  a: ArrayLike<number>,
  b: ArrayLike<number>,
  won: ArrayLike<number>,
): PairedResult {
  const x = placements(a, won),
    y = placements(b, won);
  const m = x.win.length,
    n = x.loss.length;
  const v =
    (covariance(x.win, x.win) + covariance(y.win, y.win) - 2 * covariance(x.win, y.win)) / m +
    (covariance(x.loss, x.loss) + covariance(y.loss, y.loss) - 2 * covariance(x.loss, y.loss)) / n;
  const difference = y.auc - x.auc;
  const se = Math.sqrt(Math.max(0, v));
  const pValue = se < 1e-12 ? (Math.abs(difference) < 1e-12 ? 1 : 0) : twoSidedP(difference / se);
  return { difference, low: difference - Z95 * se, high: difference + Z95 * se, pValue };
}

/**
 * An AUC and its standard error on the logit scale, where small groups behave better near 0 and 1.
 * A flawless small group has a DeLong error of zero, so it gets half a wrong pair and the Hanley-McNeil error instead.
 */
function onLogit(r: AucResult): { x: number; se: number } {
  let a = r.auc,
    se = r.se;
  if (!(a > 0 && a < 1)) {
    const pairs = r.wins * r.losses,
      top = Math.max(a, 1 - a) - 0.5 / pairs;
    const q1 = top / (2 - top),
      q2 = (2 * top * top) / (1 + top);
    se = Math.sqrt(
      (top * (1 - top) + (r.wins - 1) * (q1 - top * top) + (r.losses - 1) * (q2 - top * top)) / pairs,
    );
    a = a >= 1 ? top : 1 - top;
  }
  return { x: Math.log(a / (1 - a)), se: se / (a * (1 - a)) };
}

/** Two AUCs from separate groups of leads, compared on the logit scale. */
export function compareIndependent(a: AucResult, b: AucResult): number {
  const x = onLogit(a),
    y = onLogit(b),
    se = Math.hypot(x.se, y.se);
  return se < 1e-12 ? (a.auc === b.auc ? 1 : 0) : twoSidedP((x.x - y.x) / se);
}
