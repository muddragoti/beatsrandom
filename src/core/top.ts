import type { TopGroup } from "./types.js";
import type { Groups } from "./auc.js";
import { firmsIn } from "./verdict.js";

const SHARES = [0.01, 0.02, 0.05, 0.1];
/** Four sizes are tried, and the best one is shown. So each has to be far less likely than one in a hundred. */
const SURE = 0.01 / SHARES.length;
const FEWEST = 10,
  LIFT = 2,
  /** So many wins at one end look like scores that were set after the sale. */
  TOO_GOOD = 0.9;

/** The chance of `k` or more wins among `n` leads that each win with probability `p`. */
export function atLeast(k: number, n: number, p: number): number {
  if (k <= 0) return 1;
  if (p <= 0) return 0;
  let term = n * Math.log1p(-p),
    below = Math.exp(term);
  for (let i = 1; i < k; i++) {
    term += Math.log((n - i + 1) / i) + Math.log(p / (1 - p));
    below += Math.exp(term);
  }
  return Math.max(0, 1 - below);
}

/**
 * A score can be no better than a coin over all leads and still find the few very best ones. Picking pairs at random hardly
 * ever draws one of those, so the main figure does not show it. This looks at the best-scored leads alone.
 */
export function topOnly(
  score: Float64Array,
  won: Uint8Array,
  company: Groups | null = null,
): TopGroup | null {
  const sorted = Float64Array.from(score).sort(),
    n = score.length,
    wins = won.reduce((a, b) => a + b, 0),
    seen = new Set<number>();
  let best: TopGroup | null = null,
    least = SURE;
  for (const share of SHARES) {
    const from = sorted[n - Math.max(1, Math.round(share * n))]!;
    if (seen.has(from)) continue;
    seen.add(from);
    const rows = [...score.keys()].filter((i) => score[i]! >= from),
      own = rows.reduce((a, i) => a + won[i]!, 0),
      rest = (wins - own) / (n - rows.length),
      rate = own / rows.length;
    if (rows.length < FEWEST || rows.length > 0.2 * n || rate < LIFT * rest || rate > TOO_GOOD) continue;
    // Colleagues are won or lost together, so each company counts once, and a large one among strangers does too.
    const each = company ? rows.length / firmsIn(rows.map((i) => company[i]!)).alike : 1;
    const luck = atLeast(Math.floor(own / each), Math.round(rows.length / each), rest);
    if (luck >= least) continue;
    least = luck;
    best = { leads: rows.length, wins: own, rate, rest };
  }
  return best;
}
