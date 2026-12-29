import type { Mapping, Table } from "./types.js";
import { isBlank, parseDate, readScores } from "./values.js";

const WON = ["1", "yes", "y", "true", "t", "won", "win", "closed won", "closedwon", "closed-won", "converted", "customer", "success", "purchased", "bought", "signed", "booked", "sale", "paid", "subscribed"];
const LOST = ["0", "no", "n", "false", "f", "lost", "loss", "closed lost", "closedlost", "closed-lost", "not converted", "unqualified", "disqualified", "failure", "rejected", "churned", "dead", "no sale"];
const OPEN = ["open", "in progress", "pending", "new", "working", "nurture", "nurturing", "contacted", "qualified"];

const SCORE_NAMES = /(^|[^a-z])(score|grade|rating|propensity|likelihood|probability|rank)([^a-z]|$)/i;
const OUTCOME_NAMES = /(^|[^a-z])(outcome|converted|conversion|won|is_?won|result|customer|status|stage|closed_?won|y|target|subscribed|purchased)([^a-z]|$)/i;
const CREATED_NAMES = /creat|(^|[^a-z])(received|submitted|signup|sign_up|lead_?date|date)([^a-z]|$)/i;
const CLOSED_NAMES = /(clos|convert|won|outcome|customer|conversion).*(date|at|time|on)|(date|time).*(clos|convert|won)/i;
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

export interface OutcomeGuess { won: string[]; lost: string[]; unknown: string[]; filledMeansWon: boolean; confident: boolean }

export function guessOutcome(values: string[]): OutcomeGuess {
  const d = distinct(values);
  const keys = [...d.keys()].filter((k) => k !== "");
  const blank = d.has("");
  const won = keys.filter((k) => WON.includes(k));
  const lost = keys.filter((k) => LOST.includes(k));
  const unknown = keys.filter((k) => !won.includes(k) && !lost.includes(k));
  const dates = keys.length > 0 && keys.slice(0, 50).every((k) => !Number.isNaN(parseDate(k)));
  if (blank && ((won.length > 0 && lost.length === 0 && unknown.length === 0) || dates)) {
    return { won: [], lost: [], unknown: [], filledMeansWon: true, confident: true };
  }
  // "Lead stage" columns: a customer stage plus stages that are neither. Unknown stays unknown.
  return { won, lost, unknown, filledMeansWon: false, confident: won.length > 0 && lost.length > 0 && unknown.every((u) => OPEN.includes(u)) };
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

const share = (values: string[], f: (v: string) => boolean): number => {
  const filled = values.filter((v) => !isBlank(v));
  return filled.length === 0 ? 0 : filled.filter(f).length / filled.length;
};

/** Proposes a role for each column from its name and its values. The person can override every choice. */
export function detectMapping(t: Table): Mapping {
  const taken = new Set<number>();
  const isDates = (v: string[]) => share(v, (x) => !Number.isNaN(parseDate(x)));

  // Outcome first: a column whose values say won and lost is the strongest signal in the file.
  let outcome = -1;
  let bestOutcome = 0;
  t.headers.forEach((h, i) => {
    const g = guessOutcome(columnValues(t, i).slice(0, 5000));
    const named = OUTCOME_NAMES.test(norm(h));
    const s = (g.confident ? (named ? 12 : 4) : g.won.length > 0 && named ? 6 : 0) - (g.filledMeansWon ? 1 : 0);
    // A bare 0/1 column with no telling name could be anything.
    const flagOnly = !named && g.won.every((w) => ["1", "yes", "y", "true", "t"].includes(w));
    if (s - (flagOnly ? 3 : 0) > bestOutcome) { bestOutcome = s - (flagOnly ? 3 : 0); outcome = i; }
  });
  if (outcome >= 0) taken.add(outcome);

  const score = pick(t, taken, SCORE_NAMES, (v) => {
    const s = readScores(v, t.delimiter);
    const filled = v.length - s.blank;
    if (filled === 0 || isDates(v) > 0.5) return 0;
    return (filled - s.unreadable) / filled > 0.8 ? 2 : 0;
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
  return { score, outcome, created, outcomeDate, segment, won: g.won, lost: g.lost, filledMeansWon: g.filledMeansWon };
}
