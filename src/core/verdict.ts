import type { AucResult, Verdict } from "./types.js";

/**
 * With 30 wins against many losses, a genuinely useful score (65 right in 100) is told apart from a coin about
 * 76% of the time. Below that the honest answer is usually "cannot tell". Derivation in docs/statistics.md.
 */
export const MIN_WINS = 30;
export const MIN_LOSSES = 30;
/** Leads of one company are not separate results. With fewer companies than this, no range can be trusted. */
export const MIN_COMPANIES = 30;
/** One company that holds a third of the leads decides the answer by itself, however many others there are. A judgement call. */
const MIN_ALIKE = 15;

/** How many companies the leads come from, how many it would be if all were the same size, and the size of the largest. */
export interface Firms {
  count: number;
  alike: number;
  largest: number;
}
export function firmsIn(company: ArrayLike<number>): Firms {
  const sizes = new Map<number, number>();
  for (let i = 0; i < company.length; i++) sizes.set(company[i]!, (sizes.get(company[i]!) ?? 0) + 1);
  const all = [...sizes.values()];
  return {
    count: sizes.size,
    alike: company.length ** 2 / all.reduce((a, m) => a + m * m, 0),
    largest: all.reduce((a, m) => Math.max(a, m), 0),
  };
}
export const FEW_COMPANIES = "Not enough companies yet";
/** Too few companies, or too much weight on a few of them, for a range that can be trusted. */
export const tooFewFirms = (f: Firms): boolean => f.count < MIN_COMPANIES || f.alike < MIN_ALIKE;
/** Few scores made on day one get this far, so an answer beyond it comes with a condition. */
const HARD_TO_BELIEVE = 0.85;

/** Right picks in 100. Only a flawless score shows 100, and only a hopeless one shows 0. */
export const picks = (auc: number): number =>
  auc >= 1 ? 100 : auc <= 0 ? 0 : Math.min(99, Math.max(1, Math.round(auc * 100)));

/** A range in picks out of 100, worded so that it never reads "99 to 99" and never sits outside the 99 shown beside it. */
export function span(low: number, high: number): string {
  if (low >= 0.99) return "99 or more";
  if (high <= 0.01) return "1 or less";
  if (picks(low) !== picks(high)) return `${picks(low)} to ${picks(high)}`;
  const one = (x: number) =>
    String(Number((x >= 1 ? 100 : x <= 0 ? 0 : Math.min(99.9, Math.max(0.1, x * 100))).toFixed(1)));
  return one(low) === one(high) ? `very close to ${one(low)}` : `${one(low)} to ${one(high)}`;
}

/** True when the report has an answer to show, whatever it is. */
export const answered = (r: { result: AucResult | null; verdict: Verdict }): boolean =>
  r.result !== null && r.verdict.kind !== "not-enough-data" && r.verdict.kind !== "unclear";

/** True for an answer that says the score helps. "Suspiciously good" does not. */
export const beatsCoin = (v: Verdict): boolean =>
  v.kind === "barely" || v.kind === "useful" || v.kind === "strong";

/** A part of the leads this many points away from the rest has another score in effect, even if both beat a coin. */
export const FAR = 10;

/** Which side of a coin an answer is on: better, worse, or not shown to be either. */
export const side = (v: Verdict): "better" | "worse" | "neither" =>
  beatsCoin(v) || v.kind === "too-good"
    ? "better"
    : v.kind === "backwards" || v.kind === "too-bad"
      ? "worse"
      : "neither";

/** `firms` says which companies the leads come from, when that is known. */
export function verdict(
  r: AucResult | null,
  wins: number,
  losses: number,
  firms: Firms | null = null,
): Verdict {
  if (!r || wins < MIN_WINS || losses < MIN_LOSSES) {
    const need: string[] = [];
    if (wins < MIN_WINS) need.push(`${MIN_WINS - wins} more ${MIN_WINS - wins === 1 ? "win" : "wins"}`);
    if (losses < MIN_LOSSES)
      need.push(`${MIN_LOSSES - losses} more ${MIN_LOSSES - losses === 1 ? "loss" : "losses"}`);
    return {
      kind: "not-enough-data",
      title: "Not enough results yet",
      detail: `There are ${wins} ${wins === 1 ? "win" : "wins"} and ${losses} ${losses === 1 ? "loss" : "losses"} to go on. A fair answer needs at least ${MIN_WINS} of each, so ${need.join(" and ")}.`,
    };
  }
  if (firms && tooFewFirms(firms)) {
    const leads = (wins + losses).toLocaleString("en-US"),
      few = firms.count < MIN_COMPANIES;
    return {
      kind: "not-enough-data",
      title: FEW_COMPANIES,
      detail: `These ${leads} leads come from ${few ? `only ${firms.count} ${firms.count === 1 ? "company" : "companies"}` : `${firms.count.toLocaleString("en-US")} companies, and a few of those hold most of them. The largest has ${firms.largest.toLocaleString("en-US")}`}. Colleagues tend to be won or lost together, so that is closer to ${few ? firms.count : Math.round(firms.alike)} results than to ${leads}. A fair answer needs leads from ${few ? `at least ${MIN_COMPANIES}` : "more"} companies${few ? "" : " of about the same size"}.`,
    };
  }
  const lo = picks(r.low),
    hi = picks(r.high);
  if (r.high < 0.5 && r.auc <= 0.05)
    return {
      kind: "too-bad",
      title: "Suspiciously bad",
      detail: `Almost every win has a lower score than the losses. No honest score is that wrong. The likely cause is that scores were cleared or changed once the deal was decided, or that 1 is your best grade. Do not act on this. Test the score as it stood when the lead arrived.`,
    };
  if (r.high < 0.5)
    return {
      kind: "backwards",
      title: "Your score is backwards",
      detail: `Leads with higher scores win less often. Check whether the scale was flipped in an export or a formula.`,
    };
  if (r.low <= 0.5) {
    if (r.high < 0.6)
      return {
        kind: "no-better",
        title: "No better than a coin flip",
        detail: `There are enough results here to rule out a useful score. At best it picks the winner ${hi} times in 100.`,
      };
    return {
      kind: "cannot-tell",
      title: "Too close to call",
      detail: `The true figure could be anywhere from ${lo} to ${hi} in 100, and a coin gets 50. More finished leads would settle it.`,
    };
  }
  if (r.auc >= 0.95)
    return {
      kind: "too-good",
      title: "Suspiciously good",
      detail: `Almost no score made on day one is this accurate. The likely cause is that the score kept changing after the deal was decided. Test the score as it stood when the lead arrived.`,
    };
  if (r.auc >= HARD_TO_BELIEVE)
    return {
      kind: "strong",
      title: "Yes, if it is the day-one score",
      detail: `Few scores made on the day a lead arrives are this accurate. If yours went on changing while deals were worked, this figure says nothing about new leads. If it did not, it deserves to decide who gets called first.`,
    };
  if (r.auc >= 0.75)
    return {
      kind: "strong",
      title: "Yes, comfortably",
      detail: "It deserves to decide who gets called first.",
    };
  if (r.auc >= 0.6)
    return {
      kind: "useful",
      title: "Yes, it beats a coin",
      detail: "It is worth using to order a call list, with room to improve.",
    };
  return {
    kind: "barely",
    title: "Only just",
    detail: "The edge is real but small. It will not change much for a rep.",
  };
}
