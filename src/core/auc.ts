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

/** A number for each lead. Leads with the same number belong together, such as the contacts of one company. */
export type Groups = ArrayLike<number>;

/**
 * Variance of a sum when the leads of a company tend to end alike: their parts are added up before they are squared
 * (Obuchowski 1997). `part[i]` is how far lead i moves the result away from its centre.
 */
function byGroup(part: ArrayLike<number>, group: Groups): number {
  const sums = new Map<number, number>();
  for (let i = 0; i < part.length; i++) sums.set(group[i]!, (sums.get(group[i]!) ?? 0) + part[i]!);
  let s = 0;
  for (const v of sums.values()) s += v * v;
  return sums.size > 1 ? (s * sums.size) / (sums.size - 1) : 0;
}

/** How far each lead moves the AUC away from its centre, in the order of the leads. */
function parts(p: Placements, won: ArrayLike<number>): Float64Array {
  let w = 0,
    l = 0;
  return Float64Array.from({ length: won.length }, (_, i) =>
    won[i] ? (p.win[w++]! - p.auc) / p.win.length : (p.loss[l++]! - p.auc) / p.loss.length,
  );
}

/** Puts a 95% range around an AUC, on the logit scale so that it stays inside 0 to 1. `few` is the smaller side's size. */
function ranged(base: Omit<AucResult, "low" | "high">, few: number): AucResult {
  const { auc: a, se } = base;
  if (!(a > 0 && a < 1)) {
    const slack = Math.min(1, 3 / Math.max(1, few));
    return a >= 1 ? { ...base, low: 1 - slack, high: 1 } : { ...base, low: 0, high: slack };
  }
  const logit = Math.log(a / (1 - a)),
    half = (Z95 * se) / (a * (1 - a)),
    inv = (x: number) => 1 / (1 + Math.exp(-x));
  return { ...base, low: inv(logit - half), high: inv(logit + half) };
}

/**
 * AUC with a 95% DeLong interval. `group` says which leads belong to one company, and widens the range for it.
 * When wins and losses separate perfectly the DeLong variance is zero, which would claim certainty.
 * There the open end falls back to the rule of three on the smaller side.
 */
export function auc(
  score: ArrayLike<number>,
  won: ArrayLike<number>,
  group: Groups | null = null,
): AucResult {
  const p = placements(score, won);
  const wins = p.win.length,
    losses = p.loss.length;
  const variance = group
    ? byGroup(parts(p, won), group)
    : covariance(p.win, p.win) / Math.max(1, wins) + covariance(p.loss, p.loss) / Math.max(1, losses);
  const side = (w: number) =>
    group
      ? new Set(Array.from(won, (x, i) => (x === w ? group[i]! : -1)).filter((g) => g >= 0)).size
      : Infinity;
  const few = Math.min(wins, losses),
    flat = !(p.auc > 0 && p.auc < 1);
  return ranged(
    { auc: p.auc, se: Math.sqrt(variance), wins, losses },
    flat ? Math.min(few, side(1), side(0)) : few,
  );
}

/** How the chance to win rises with the place in score order, as steps that never go down. It can follow a sudden jump. */
function steps(score: Float64Array, won: Uint8Array): Float64Array {
  const order = Array.from(score, (_, i) => i).sort((a, b) => score[a]! - score[b]!),
    blocks: { n: number; wins: number }[] = [];
  order.forEach((i, k) => {
    // Leads with the same score have the same chance.
    if (k && score[i] === score[order[k - 1]!]) {
      const last = blocks.at(-1)!;
      last.n++;
      last.wins += won[i]!;
      return;
    }
    settle();
    blocks.push({ n: 1, wins: won[i]! });
  });
  settle();
  function settle() {
    for (let b = blocks.at(-1), a = blocks.at(-2); a && b && a.wins * b.n >= b.wins * a.n;) {
      blocks.pop();
      a.n += b.n;
      a.wins += b.wins;
      b = a;
      a = blocks.at(-2);
    }
  }
  const p = new Float64Array(score.length);
  let k = 0;
  for (const { n, wins } of blocks) for (let j = 0; j < n; j++) p[order[k++]!] = wins / n;
  return p;
}

/** The same as a logistic curve, which is smooth. */
function curve(score: Float64Array, won: Uint8Array): Float64Array {
  const x = midranks(score).map((p) => (2 * p - 1) / score.length - 1);
  let a = 0,
    b = 0;
  for (let step = 0; step < 25; step++) {
    let g = 0,
      h = 0,
      aa = 1e-9,
      ab = 0,
      bb = 1e-9;
    x.forEach((v, i) => {
      const p = 1 / (1 + Math.exp(-a - b * v)),
        w = p * (1 - p);
      g += won[i]! - p;
      h += (won[i]! - p) * v;
      aa += w;
      ab += w * v;
      bb += w * v * v;
    });
    const d = aa * bb - ab * ab,
      da = (bb * g - ab * h) / d,
      db = (aa * h - ab * g) / d;
    a += Math.max(-2, Math.min(2, da));
    b += Math.max(-2, Math.min(2, db));
    if (Math.abs(da) + Math.abs(db) < 1e-6) break;
  }
  return Float64Array.from(x, (v) => 1 / (1 + Math.exp(-a - b * v)));
}

/**
 * The AUC to expect inside groups when nothing but the score decides who wins. Groups that follow the score each hold a small part
 * of its range, so even a very good score has little to show there. A result inside groups speaks against the score only if it is
 * lower than this. Nobody knows how the chance to win rises with the score, so the lower of two answers counts.
 */
export function withinIfGood(score: Float64Array, won: Uint8Array, group: ArrayLike<number>): number {
  const order = Array.from(score, (_, i) => i).sort((a, b) => score[a]! - score[b]!),
    rows = new Map<number, number[]>();
  for (const i of order) {
    const r = rows.get(group[i]!);
    if (r) r.push(i);
    else rows.set(group[i]!, [i]);
  }
  return Math.min(...[curve, steps].map((f) => expected(score, f(score, won), rows)));
}

/** The AUC among leads of the same group, given each lead's chance to win. The rows of a group are in score order. */
function expected(score: Float64Array, p: Float64Array, rows: Map<number, number[]>): number {
  let right = 0,
    pairs = 0;
  for (const r of rows.values()) {
    let below = 0,
      all = 0;
    for (let k = 0; k < r.length;) {
      // Leads with the same score are a coin toss, and one lead makes no pair with itself.
      let end = k,
        w = 0,
        l = 0,
        own = 0;
      for (; end < r.length && score[r[end]!] === score[r[k]!]; end++) {
        const q = p[r[end]!]!;
        w += q;
        l += 1 - q;
        own += q * (1 - q);
      }
      right += w * below + (w * l - own) / 2;
      below += l;
      all += w;
      pairs -= own;
      k = end;
    }
    pairs += all * below;
  }
  return pairs > 0 ? right / pairs : 0.5;
}

/** Where each lead stands among those of its own period, and how many pairs of a won and a lost lead each period has. */
function inside(score: Float64Array, won: Uint8Array, period: ArrayLike<number>) {
  const rows = new Map<number, number[]>();
  for (let i = 0; i < score.length; i++) {
    const r = rows.get(period[i]!);
    if (r) r.push(i);
    else rows.set(period[i]!, [i]);
  }
  const place = new Float64Array(score.length),
    weight = new Float64Array(score.length),
    each = new Map<number, { pairs: number; right: number }>();
  for (const [name, r] of rows) {
    const w = r.map((i) => won[i]!),
      p = placements(
        r.map((i) => score[i]!),
        w,
      ),
      m = p.win.length,
      n = p.loss.length;
    each.set(name, { pairs: m * n, right: m && n ? m * n * p.auc : 0 });
    if (!m || !n) continue;
    let a = 0,
      b = 0;
    r.forEach((i, k) => {
      place[i] = w[k] ? p.win[a++]! : p.loss[b++]!;
      weight[i] = w[k] ? n : m;
    });
  }
  return { place, weight, each };
}

/**
 * The AUC among leads of the same period only, and how it compares with the AUC over all of them.
 * A rep chooses between leads that are there at the same time. Over all periods, scores and win rates that both rose make a
 * useless score look good, and scores that rose while win rates fell make a good one look bad.
 */
export function aucWithin(
  score: Float64Array,
  won: Uint8Array,
  period: ArrayLike<number>,
  group: Groups | null = null,
): { result: AucResult; pValue: number } | null {
  const { place, weight, each } = inside(score, won, period);
  let pairs = 0,
    right = 0;
  for (const e of each.values()) {
    pairs += e.pairs;
    right += e.right;
  }
  if (each.size < 2 || !pairs) return null;
  const a = right / pairs,
    all = placements(score, won),
    apart = parts(all, won),
    own = place.map((v, i) => (weight[i]! * (v - a)) / pairs),
    alone = group ?? Float64Array.from(score, (_, i) => i),
    gap = Math.sqrt(
      byGroup(
        own.map((v, i) => v - apart[i]!),
        alone,
      ),
    ),
    wins = all.win.length,
    losses = all.loss.length;
  return {
    result: ranged({ auc: a, se: Math.sqrt(byGroup(own, alone)), wins, losses }, Math.min(wins, losses)),
    pValue: gap < 1e-12 ? 1 : twoSidedP((a - all.auc) / gap),
  };
}

/** `aucWithin` for the leads of all periods but one. The places are found once, so asking about many periods is quick. */
export function aucWithinOthers(
  score: Float64Array,
  won: Uint8Array,
  period: ArrayLike<number>,
  group: Groups | null = null,
): (but: number) => AucResult | null {
  const { place, weight, each } = inside(score, won, period);
  return (but) => {
    let pairs = 0,
      right = 0;
    for (const [name, e] of each)
      if (name !== but) {
        pairs += e.pairs;
        right += e.right;
      }
    if (each.size < 3 || !pairs) return null;
    const a = right / pairs,
      rows = Array.from(place.keys()).filter((i) => period[i] !== but),
      wins = rows.reduce((x, i) => x + won[i]!, 0),
      own = rows.map((i) => (weight[i]! * (place[i]! - a)) / pairs),
      se = Math.sqrt(byGroup(own, group ? rows.map((i) => group[i]!) : rows));
    return ranged({ auc: a, se, wins, losses: rows.length - wins }, Math.min(wins, rows.length - wins));
  };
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
  group: Groups | null = null,
): PairedResult {
  const x = placements(a, won),
    y = placements(b, won);
  const m = x.win.length,
    n = x.loss.length;
  const one = group && parts(x, won),
    two = group && parts(y, won);
  const v = group
    ? byGroup(
        two!.map((t, i) => t - one![i]!),
        group,
      )
    : (covariance(x.win, x.win) + covariance(y.win, y.win) - 2 * covariance(x.win, y.win)) / m +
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
