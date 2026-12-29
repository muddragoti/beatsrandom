import type { Mapping, Table } from "./types.js";
import { dateShare, isBlank, readScores } from "./values.js";

const WON = ["1", "yes", "y", "true", "t", "won", "win", "closed won", "closedwon", "closed-won", "converted", "customer", "success", "purchased", "bought", "signed", "booked", "sale", "paid", "subscribed"];
const LOST = ["0", "no", "n", "false", "f", "lost", "loss", "closed lost", "closedlost", "closed-lost", "not converted", "unqualified", "disqualified", "failure", "rejected", "dead", "no sale"];
export const OPEN = ["open", "in progress", "pending", "new", "working", "nurture", "nurturing", "contacted", "qualified"];

const SCORE_NAMES = /(^|[^a-z])(score|grade|rating|propensity|likelihood|probability|rank)([^a-z]|$)/i;
const OUTCOME_NAMES = /(^|[^a-z])(outcome|converted|conversion|won|is_?won|result|customer|status|stage|closed_?won|y|target|subscribed|purchased)([^a-z]|$)/i;
const CREATED_NAMES = /creat|(^|[^a-z])(received|submitted|signup|sign_up|lead_?date|date)([^a-z]|$)/i;
const CLOSED_NAMES = /(clos|convert|won|outcome|customer|conversion).*(date|at|time|on)|(date|time).*(clos|convert|won)/i;
/** A date with one of these names marks a win. "Stage changed" or "status date" does not. */
const WON_DATE_NAMES = /(^|[^a-z])(won|win|convert(ed)?|conversion|customer|purchased?|subscribed|signed|sold|paid)([^a-z]|$)/i;
const SEGMENT_NAMES = /segment|region|source|channel|industry|country|tier|size|owner|rep(resentative)?$|team/i;

const norm = (s: string) => s.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_.-]+/g, " ").toLowerCase().trim();

export function columnValues(t: Table, i: number): string[] {
  return t.rows.map((r) => r[i] ?? "");
}

/** Counts distinct values, stopping once there are more than `cap`. */
export function distinct(values: string[], cap = 200): Map<string, number> {
  const m = new Map<string, number>();
  for (const v of values) {
    const k = isBlank(v) ? "" : v.trim().toLowerCase();
    m.set(k, (m.get(k) ?? 0) + 1);
    if (m.size > cap) break;
  }
  return m;
}

export interface OutcomeGuess { won: string[]; lost: string[]; unknown: string[]; filledMeansWon: boolean; byDate: boolean; confident: boolean }

export function guessOutcome(values: string[]): OutcomeGuess {
  const d = distinct(values);
  const keys = [...d.keys()].filter((k) => k !== "");
  const blank = d.has("");
  const won = keys.filter((k) => WON.includes(k));
  const lost = keys.filter((k) => LOST.includes(k));
  const unknown = keys.filter((k) => !won.includes(k) && !lost.includes(k));
  const dates = keys.length > 0 && dateShare(keys) === 1;
  if (blank && ((won.length > 0 && lost.length === 0 && unknown.length === 0) || dates)) {
    return { won: [], lost: [], unknown: [], filledMeansWon: true, byDate: dates, confident: true };
  }
  // "Lead stage" columns: a customer stage plus stages that are neither. Unknown stays unknown.
  return { won, lost, unknown, filledMeansWon: false, byDate: false, confident: won.length > 0 && lost.length > 0 && unknown.every((u) => OPEN.includes(u)) };
}

/** How strongly a column looks like the outcome. Zero means it does not. */
function outcomeRank(header: string, values: string[]): number {
  const g = guessOutcome(values), name = norm(header), stage = /(^|[^a-z])(stage|status)([^a-z]|$)/.test(name);
  if (g.byDate) return WON_DATE_NAMES.test(name) && !stage ? 7 : 0;
  const named = OUTCOME_NAMES.test(name), flag = g.won.every((w) => ["1", "yes", "y", "true", "t"].includes(w));
  if (g.filledMeansWon) return named ? 8 : flag ? 0 : 3;
  // Words such as "won" and "lost" beat a bare yes and no, which could be about anything.
  const words = g.won.length > 0 && g.lost.length > 0;
  if (words && !flag) return (named ? 14 : 5) + (g.confident ? 0.5 : 0);
  if (words && g.confident) return named ? 12 : 1;
  return g.won.length > 0 && named ? 6 : 0;
}

function pick(t: Table, taken: Set<number>, name: RegExp, ok: (values: string[]) => number): number {
  let best = -1;
  let bestScore = 0;
  t.headers.forEach((h, i) => {
    if (taken.has(i)) return;
    const fit = ok(columnValues(t, i).slice(0, 2000));
    if (fit <= 0) return;
    const s = fit + (name.test(norm(h)) ? 10 : 0);
    if (s > bestScore) { bestScore = s; best = i; }
  });
  return bestScore >= 10 ? best : -1;
}

/** Proposes a role for each column from its name and its values. The person can override every choice. */
export function detectMapping(t: Table): Mapping {
  const taken = new Set<number>();
  const isDates = dateShare;

  // Outcome first: a column whose values say won and lost is the strongest signal in the file.
  const ranks = t.headers.map((h, i) => outcomeRank(h, columnValues(t, i).slice(0, 5000)));
  const top = Math.max(0, ...ranks);
  const outcome = top > 0 ? ranks.indexOf(top) : -1;
  // Another column that could be the outcome too. The report checks whether it would change the answer.
  const second = Math.max(0, ...ranks.filter((_, i) => i !== outcome));
  const rival = second >= 12 ? ranks.findIndex((r, i) => i !== outcome && r === second) : -1;
  if (outcome >= 0) taken.add(outcome);

  const score = pick(t, taken, SCORE_NAMES, (v) => {
    const s = readScores(v, t.delimiter);
    const filled = v.filter((x) => !isBlank(x)).length;
    if (filled === 0 || isDates(v) > 0.5) return 0;
    return s.values.filter((x) => !Number.isNaN(x)).length / filled > 0.8 ? 2 : 0;
  });
  if (score >= 0) taken.add(score);

  const outcomeDate = pick(t, taken, CLOSED_NAMES, (v) => (isDates(v) > 0.8 ? 1 : 0));
  if (outcomeDate >= 0) taken.add(outcomeDate);
  const created = pick(t, taken, CREATED_NAMES, (v) => (isDates(v) > 0.8 ? 1 : 0));
  if (created >= 0) taken.add(created);
  const segment = pick(t, taken, SEGMENT_NAMES, (v) => {
    const n = distinct(v, 31).size;
    return n >= 2 && n <= 30 ? 1 : 0;
  });

  const g = outcome >= 0 ? guessOutcome(columnValues(t, outcome)) : { won: [], lost: [], filledMeansWon: false };
  return { score, outcome, created, outcomeDate, segment, rival, won: g.won, lost: g.lost, filledMeansWon: g.filledMeansWon };
}
