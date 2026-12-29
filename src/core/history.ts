import type { Table } from "./types.js";
import { columnValues } from "./columns.js";
import { InputError } from "./csv.js";
import { DAY, dateShare, isBlank, parseNumber, readDates, readScores } from "./values.js";

export interface Version {
  value: string;
  timestamp: string;
}
export type AsOf = { known: true; value: string } | { known: false };

/**
 * HubSpot keeps up to 45 past values per contact property, and 20 for deals and companies. At this length the oldest may be missing.
 * https://knowledge.hubspot.com/properties/export-property-history
 */
export const HISTORY_LIMIT = 45;
const OTHER_LIMIT = 20;

/** The value a property held at `when`. Unknown, never guessed, if history may have been cut before then. */
export function valueAt(history: Version[] | undefined, when: number): AsOf {
  return asOf(
    (history ?? []).map((v) => ({ value: v.value ?? "", t: Date.parse(v.timestamp) })),
    when,
  );
}
function asOf(history: { value: string; t: number }[], when: number, limit = HISTORY_LIMIT): AsOf {
  const h = history.filter((v) => !Number.isNaN(v.t)).sort((a, b) => b.t - a.t);
  const hit = h.find((v) => v.t <= when);
  if (hit) return { known: true, value: hit.value };
  return h.length >= limit ? { known: false } : { known: true, value: "" };
}

/** What was done to put each score back to the day its lead arrived. */
export interface Rebuilt {
  days: number;
  /** Leads whose score that day was not today's. */
  changed: number;
  /** Leads that had both. */
  compared: number;
  /** Left out: won or lost by then, history cut off before then, or no created date. */
  decided: number;
  cut: number;
  undated: number;
  /** False when nothing says on which day deals were won, so that some may have been won before the score was read. */
  certain: boolean;
}

const ID = /^(record|contact|lead|deal|company|object|hs object|vid) ?(id|identifier)$|^(id|vid)$/;
const words = (h: string) =>
  h
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[^a-zA-Z]+/g, " ")
    .toLowerCase()
    .trim();
const key = (v: string | undefined) => (v ?? "").trim().toLowerCase();
/** Shares of the cells that have to agree before two files are taken to belong together. Judgement calls. */
const MATCHED = 0.5,
  SAME_NOW = 0.8,
  READABLE = 0.9;
const CANNOT =
  "In HubSpot, open Settings, then Properties. Hover over your score, choose More, then Export property history, and use that file.";

/**
 * Reads an export of one property's history: one row for each record, with its values and their dates from newest to oldest, or one
 * row for each change. HubSpot's help page describes the columns but does not name them, so they are told apart by what they hold.
 */
function readHistory(t: Table): Map<string, { value: string; t: number }[]> {
  const names = t.headers.map(words),
    id = names.findIndex((n) => ID.test(n));
  if (id < 0) throw new InputError(`The history file has no column called "Record ID". ${CANNOT}`);
  const numbers: number[] = [],
    dates: number[] = [],
    empty: number[] = [];
  names.forEach((_, c) => {
    if (c === id) return;
    const filled = columnValues(t, c).filter((v) => !isBlank(v));
    if (!filled.length) {
      empty.push(c);
      return;
    }
    if (filled.filter((v) => !Number.isNaN(parseNumber(v))).length >= READABLE * filled.length)
      numbers.push(c);
    else if (dateShare(filled.map(noZone)) >= READABLE) dates.push(c);
  });
  // A score starts out blank. Where that is the oldest value of every record, its column holds dates and no numbers.
  const apart = (dates[0] ?? 0) - (numbers[0] ?? 0);
  for (const d of dates) if (empty.includes(d - apart)) numbers.push(d - apart);
  numbers.sort((a, b) => a - b);
  if (!numbers.length || numbers.length !== dates.length)
    throw new InputError(
      `The history file should hold a date for each score. It has ${numbers.length} ${numbers.length === 1 ? "column" : "columns"} of numbers and ${dates.length} of dates. ${CANNOT}`,
    );
  // One reading for all date columns: the first ones have the most values, so they settle day-first or month-first for the rest.
  const cells = dates.flatMap((c) => t.rows.map((r) => noZone(r[c] ?? ""))),
    when = readDates(cells).values,
    out = new Map<string, { value: string; t: number }[]>();
  t.rows.forEach((r, i) => {
    const k = key(r[id]);
    if (!k) return;
    const list = out.get(k) ?? [];
    out.set(k, list);
    numbers.forEach((c, n) => {
      const at = when[n * t.rows.length + i]!;
      if (!Number.isNaN(at)) list.push({ value: (r[c] ?? "").trim(), t: at });
    });
  });
  return out;
}
const decimals = (v: number) => (Number.isNaN(v) ? 0 : (String(v).split(".")[1]?.length ?? 0));
const noZone = (v: string) => v.trim().replace(/\s*\(?(utc|gmt)\)?$/i, "");

/**
 * Puts back the score each lead had `days` days after it was created. The leads file keeps its columns and loses the leads that
 * cannot be judged: those won or lost by then, and those whose history no longer reaches back that far.
 */
export function rebuild(
  leads: Table,
  file: Table,
  map: { score: number; created: number; outcomeDate: number },
  days = 1,
): { table: Table; rebuilt: Rebuilt } {
  if (map.score < 0) throw new InputError("Choose the score column first.");
  if (map.created < 0)
    throw new InputError(
      "To put scores back, the leads file needs the date each lead was created. Export it with HubSpot's Create Date column.",
    );
  const past = readHistory(file),
    now = readScores(columnValues(leads, map.score), leads.delimiter).values;
  // The column whose values are the record IDs of the history file.
  let id = -1,
    most = 0;
  leads.headers.forEach((_, c) => {
    const n = leads.rows.filter((r) => past.has(key(r[c]))).length;
    if (c !== map.score && n > most) [id, most] = [c, n];
  });
  const scored = leads.rows.filter((_, i) => !Number.isNaN(now[i]!)).length;
  if (id < 0 || most < MATCHED * scored)
    throw new InputError(
      `Only ${most.toLocaleString("en-US")} of ${scored.toLocaleString("en-US")} scored leads are in the history file. Both files need HubSpot's Record ID, and have to come from the same kind of record.`,
    );
  let same = 0,
    both = 0;
  const latest = (h: { value: string; t: number }[]) => h.reduce((a, b) => (b.t > a.t ? b : a)).value;
  const pairs = leads.rows.flatMap((r, i) => {
    const h = past.get(key(r[id]));
    return h?.length && !Number.isNaN(now[i]!) ? [[parseNumber(latest(h)), now[i]!] as const] : [];
  });
  // One of the two files may round its scores. Half a step of the coarser one is no difference.
  const finest = (side: 0 | 1) => pairs.reduce((a, p) => Math.max(a, decimals(p[side])), 0),
    step = 10 ** -Math.min(finest(0), finest(1)),
    differs = (a: number, b: number) => !(Math.abs(a - b) < 0.51 * step);
  for (const [a, b] of pairs) {
    both++;
    if (!differs(a, b)) same++;
  }
  if (!both || same < SAME_NOW * both)
    throw new InputError(
      `The newest score in the history file is the score in "${leads.headers[map.score]}" for only ${same.toLocaleString("en-US")} of ${both.toLocaleString("en-US")} leads. It looks like the history of another score, or the two files were exported at different times.`,
    );
  const dates = [map.created, map.outcomeDate].map((c) =>
      c < 0 ? null : readDates(columnValues(leads, c)).values,
    ),
    rebuilt: Rebuilt = { days, changed: 0, compared: 0, decided: 0, cut: 0, undated: 0, certain: true },
    rows: string[][] = [],
    // The file does not say what kind of record it is about. If nothing in it has more than 20 values, 20 is the limit.
    longest = [...past.values()].reduce((a, h) => Math.max(a, h.length), 0),
    limit = longest === OTHER_LIMIT ? OTHER_LIMIT : HISTORY_LIMIT;
  leads.rows.forEach((r, i) => {
    const created = dates[0]![i]!,
      closed = dates[1]?.[i] ?? NaN;
    if (Number.isNaN(created)) {
      rebuilt.undated++;
      return;
    }
    // A day without a time stands for its end, or a score given that afternoon would seem to come later.
    const when = created + (days + (created % DAY === 0 ? 1 : 0)) * DAY;
    if (closed < when) {
      rebuilt.decided++;
      return;
    }
    const then = asOf(past.get(key(r[id])) ?? [], when, limit);
    if (!then.known) {
      rebuilt.cut++;
      return;
    }
    if (then.value !== "" && !Number.isNaN(now[i]!)) {
      rebuilt.compared++;
      if (differs(parseNumber(then.value), now[i]!)) rebuilt.changed++;
    }
    rows.push(r.map((v, c) => (c === map.score ? then.value : v)));
  });
  if (!rows.length) throw new InputError("No lead is left whose score on that day is known.");
  return { table: { ...leads, rows }, rebuilt };
}
