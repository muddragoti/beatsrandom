import type { Mapping, Table } from "./types.js";
import { dateShare, isBlank, readScores } from "./values.js";

const YES = ["1", "yes", "y", "true", "t"];
const NO = ["0", "no", "n", "false", "f"];
const WON = [...YES, "won", "win", "closedwon", "converted", "customer", "success", "purchased", "bought", "signed", "booked", "sale", "paid", "subscribed"];
const LOST = [...NO, "lost", "loss", "closedlost", "not converted", "unqualified", "disqualified", "failure", "rejected", "dead", "no sale"];
const OPEN = ["in progress", "pending", "new", "nurture", "nurturing", "contacted", "qualified"];

const SCORE_NAMES = /(^|[^a-z])(score|grade|rating|propensity|likelihood|probability|rank)([^a-z]|$)/;
const OUTCOME_NAMES = /(^|[^a-z])(outcome|converted|conversion|won|is_?won|result|customer|status|stage|closed_?won|y|target|subscribed|purchased)([^a-z]|$)/;
/** Dates that say when something else happened, or was hoped for. "First conversion" is a form fill in HubSpot. */
const OTHER_DATES = /(^|[^a-z])(first|last|latest|recent|next|activity|modified|updated|changed|edited|due|birth|expected|estimated|planned|forecast|target|lost)([^a-z]|$)/;
const ARRIVED_NAMES = /(^|[^a-z])(received|submitted|sign ?up|signed up|added|registered|enquiry|inquiry)([^a-z]|$)/;
const CLOSED_NAMES = /(clos|convert|won|outcome|customer|conversion).*(date|at|time|on)|(date|time).*(clos|convert|won)/;
/** A date with one of these names marks a win. "Stage changed" or "status date" does not. */
const WON_DATE_NAMES = /(^|[^a-z])(won|win|convert(ed)?|conversion|customer|purchased?|subscribed|signed|sold|paid)([^a-z]|$)/;
const SEGMENT_NAMES = /segment|region|source|channel|industry|country|tier|size|owner|rep(resentative)?$|team/;
/** Columns that tell an open deal from a lost one: a yes or no called "Closed" or "Lost", or the stage. */
const CLOSED_FLAG = /^((is|deal|opportunity|lead) )*(closed|lost|closed lost)( numeric)?$/;
const STAGE_NAME = /^((lead|deal|opportunity|contact|sales|pipeline|lifecycle|current) )*(stage|status)$/;

const norm = (s: string) => s.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_.-]+/g, " ").toLowerCase().trim();
/** "Closed - Not Converted" and "closed_won" mean the same as "not converted" and "won". */
const plain = (s: string) => s.trim().toLowerCase().replace(/(?<=[a-z])[\s_:/–-]+(?=[a-z])/g, " ").replace(/^closed (?=.)/, "");
/** True for a value that says the lead is still being worked, such as "Working - Contacted". */
export const isOpen = (value: string): boolean => { const v = plain(value); return OPEN.includes(v) || /^(open|working)( |$)/.test(v); };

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
  // "Closed won (Sales Pipeline)": an ending that several values share names the pipeline, not the stage.
  const ending = (k: string) => /\s*\([^()]*\)$/.exec(k)?.[0] ?? "", shared = (e: string) => e !== "" && keys.filter((k) => ending(k) === e).length > 1;
  const says = (k: string, list: string[]) => { const e = ending(k); return list.includes(plain(shared(e) ? k.slice(0, -e.length) : k)); };
  const won = keys.filter((k) => says(k, WON));
  const lost = keys.filter((k) => says(k, LOST));
  const unknown = keys.filter((k) => !won.includes(k) && !lost.includes(k));
  const dates = keys.length > 0 && dateShare(keys) === 1;
  if (blank && ((won.length > 0 && lost.length === 0 && unknown.length === 0) || dates)) {
    return { won: [], lost: [], unknown: [], filledMeansWon: true, byDate: dates, confident: true };
  }
  // "Lead stage" columns: a customer stage plus stages that are neither. Unknown stays unknown.
  return { won, lost, unknown, filledMeansWon: false, byDate: false, confident: won.length > 0 && lost.length > 0 && unknown.every(isOpen) };
}

/** How strongly a column looks like the outcome. Zero means it does not. */
function outcomeRank(header: string, values: string[]): number {
  const g = guessOutcome(values), name = norm(header), stage = /(^|[^a-z])(stage|status)([^a-z]|$)/.test(name);
  if (g.byDate) return WON_DATE_NAMES.test(name) && !OTHER_DATES.test(name) && !stage ? 7 : 0;
  const named = OUTCOME_NAMES.test(name), flag = g.won.every((w) => YES.includes(w)), words = g.won.length > 0 && g.lost.length > 0;
  // Without a telling name, only a column that itself says won, lost or converted will do. A yes or no could be about anything.
  if (!named) return words && [...g.won, ...g.lost].some((v) => /won|win|lost|loss|converted/.test(v)) ? 13 : 0;
  if (g.filledMeansWon) return 8;
  if (words && !flag) return 14 + (g.confident ? 0.5 : 0);
  if (words && g.confident) return 12;
  return g.won.length > 0 ? 6 : 0;
}

/**
 * Finds a column that tells which leads are still open, for an outcome that only says yes or no. There, "no" can mean "not yet".
 * A row is open unless it holds one of the `decided` values there. Null when the file has no such column.
 */
export function openColumn(t: Table, not: number[]): { column: number; decided: Set<string> } | null {
  const names = t.headers.map((h) => norm(h).replace(/[^a-z ]/g, "").trim());
  const find = (name: RegExp, ok: (values: string[]) => boolean) => names.findIndex((h, i) => !not.includes(i) && name.test(h) && ok(columnValues(t, i)));
  const flag = find(CLOSED_FLAG, (v) => { const keys = [...distinct(v).keys()].filter((k) => k !== ""); return keys.length > 0 && keys.every((k) => YES.includes(k) || NO.includes(k)); });
  if (flag >= 0) return { column: flag, decided: new Set(YES) };
  const stage = find(STAGE_NAME, (v) => distinct(v).has("closed") || guessOutcome(v).lost.some((k) => !isNo(k)));
  if (stage < 0) return null;
  const g = guessOutcome(columnValues(t, stage));
  return { column: stage, decided: new Set([...g.won, ...g.lost, "closed"]) };
}
export const isNo = (value: string): boolean => NO.includes(value.trim().toLowerCase());
/** True when losses are only marked by a plain "no" or a blank. */
export const saysOnlyNo = (map: Mapping): boolean => map.filledMeansWon || map.lost.every(isNo);

/** Proposes a role for each column from its name and its values. The person can override every choice. */
export function detectMapping(t: Table): Mapping {
  const taken = new Set<number>();
  /** Columns that could play a role, best name first, then in the order of the file. */
  const find = (rank: (name: string) => number, fits: (values: string[]) => boolean): number[] => {
    const found = t.headers.map((h, i) => ({ i, rank: taken.has(i) ? 0 : rank(norm(h)) }))
      .filter((c) => c.rank > 0 && fits(columnValues(t, c.i).slice(0, 2000))).sort((a, b) => b.rank - a.rank).map((c) => c.i);
    if (found.length) taken.add(found[0]!);
    return found;
  };
  const dates = (v: string[]) => dateShare(v) > 0.8;

  // Outcome first: a column whose values say won and lost is the strongest signal in the file.
  const ranks = t.headers.map((h, i) => outcomeRank(h, columnValues(t, i).slice(0, 5000)));
  const top = Math.max(0, ...ranks), outcome = top > 0 ? ranks.indexOf(top) : -1;
  // Other columns that could be the outcome too. The report checks whether they would change the answer.
  const rivals = ranks.flatMap((r, i) => (top > 0 && i !== outcome && r >= Math.min(12, top) ? [i] : []));
  if (outcome >= 0) taken.add(outcome);

  const [score = -1, ...scoreRivals] = find((n) => (SCORE_NAMES.test(n) ? 1 + Number(/score/.test(n)) + Number(/lead/.test(n)) : 0), (v) => {
    const filled = v.filter((x) => !isBlank(x)).length;
    return filled > 0 && dateShare(v) <= 0.5 && readScores(v, t.delimiter).values.filter((x) => !Number.isNaN(x)).length / filled > 0.8;
  });
  const [outcomeDate = -1] = find((n) => (OTHER_DATES.test(n) || !CLOSED_NAMES.test(n) ? 0 : /clos|won/.test(n) ? 2 : 1), dates);
  const [created = -1] = find((n) => (OTHER_DATES.test(n) ? 0 : /creat/.test(n) ? 3 : ARRIVED_NAMES.test(n) ? 2 : /^(lead )?date$/.test(n) ? 1 : 0), dates);
  const [segment = -1] = find((n) => Number(SEGMENT_NAMES.test(n)), (v) => { const n = distinct(v, 31).size; return n >= 2 && n <= 30; });

  const g = outcome >= 0 ? guessOutcome(columnValues(t, outcome)) : { won: [], lost: [], filledMeansWon: false };
  return { score, outcome, created, outcomeDate, segment, rivals, scoreRivals, won: g.won, lost: g.lost, filledMeansWon: g.filledMeansWon };
}
