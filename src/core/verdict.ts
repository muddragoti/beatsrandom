import type { AucResult, Verdict } from "./types.js";

/**
 * With 30 wins against many losses, a genuinely useful score (65 right in 100) is told apart from a coin about
 * 80% of the time. Below that the honest answer is usually "cannot tell". Derivation in docs/statistics.md.
 */
export const MIN_WINS = 30;
export const MIN_LOSSES = 30;

export const picks = (auc: number): number => Math.round(auc * 100);

export function verdict(r: AucResult | null, wins: number, losses: number): Verdict {
  if (!r || wins < MIN_WINS || losses < MIN_LOSSES) {
    const need: string[] = [];
    if (wins < MIN_WINS) need.push(`${MIN_WINS - wins} more ${MIN_WINS - wins === 1 ? "win" : "wins"}`);
    if (losses < MIN_LOSSES) need.push(`${MIN_LOSSES - losses} more ${MIN_LOSSES - losses === 1 ? "loss" : "losses"}`);
    return { kind: "not-enough-data", title: "Not enough results yet", detail: `This file has ${wins} ${wins === 1 ? "win" : "wins"} and ${losses} ${losses === 1 ? "loss" : "losses"}. A fair answer needs at least ${MIN_WINS} of each, so ${need.join(" and ")}.` };
  }
  const p = picks(r.auc), lo = picks(r.low), hi = picks(r.high);
  if (r.high < 0.5) return { kind: "backwards", title: "Your score is backwards", detail: `Leads with higher scores win less often. Reps would do better working the list from the bottom. Check whether the scale was flipped in an export or a formula.` };
  if (r.low <= 0.5) {
    if (r.high < 0.6) return { kind: "no-better", title: "No better than a coin flip", detail: `There are enough results here to rule out a useful score. At best it picks the winner ${hi} times in 100.` };
    return { kind: "cannot-tell", title: "Too close to call", detail: `The true figure could be anywhere from ${lo} to ${hi} in 100, and a coin gets 50. More finished leads would settle it.` };
  }
  if (r.auc >= 0.95) return { kind: "too-good", title: "Suspiciously good", detail: `Almost no score made on day one is this accurate. The likely cause is that the score kept changing after the deal was decided. Test the score as it stood when the lead arrived.` };
  if (r.auc >= 0.75) return { kind: "strong", title: "Yes, comfortably", detail: `Your score picks the winner ${p} times in 100. It deserves to decide who gets called first.` };
  if (r.auc >= 0.6) return { kind: "useful", title: "Yes, it beats a coin", detail: `Your score picks the winner ${p} times in 100. That is worth using to order a call list, with room to improve.` };
  return { kind: "barely", title: "Only just", detail: `Your score picks the winner ${p} times in 100, against 50 for a coin. The edge is real but small. It will not change much for a rep.` };
}
