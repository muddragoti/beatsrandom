import type { AucResult, Mapping, Maturity, Table, Verdict } from "./types.js";
import { auc } from "./auc.js";
import {
  columnValues,
  EVERYONE_ELSE,
  guessOutcome,
  isBadFit,
  isNo,
  isOpen,
  openColumn,
  saysOnlyNo,
} from "./columns.js";
import { ID_NAME } from "./fields.js";
import { quantile } from "./math.js";
import { listed } from "./share.js";
import { DAY, isBlank, noScore, readDates } from "./values.js";
import { beatsCoin, MIN_LOSSES, picks, span, verdict } from "./verdict.js";

/** Above this share of leads too new to judge, the whole report leaves them out. A judgement call. */
const MANY_TOO_NEW = 0.1;

export interface Dates {
  created: Float64Array | null;
  closed: Float64Array | null;
  today: number;
}
/** Everything that is needed to decide which leads count, and as what. */
export interface Source {
  table: Table;
  map: Mapping;
  values: Float64Array;
  dates: Dates;
  /** Rows that are copies of others. */
  skip: Set<number>;
}
/** Another way to read the same file. Each one answers a doubt about it, see doubts.ts. */
export interface Way {
  /** Every status that is not plainly open is a loss. */
  unsureIsLost?: boolean;
  /** Leads that were not won, but that something in the file shows as still open. */
  open?: (row: number) => boolean;
  /** Losses that were never real prospects. */
  notBadFits?: boolean;
}

/** The leads that go into the answer under one way of reading the file. */
export interface Selection {
  keep: number[];
  score: Float64Array;
  won: Uint8Array;
  created: Float64Array | null;
  closed: Float64Array | null;
  open: number;
  /** Leads with a plain "no" that another column shows as open. */ notYet: number;
  settles: ReturnType<typeof openColumn>;
  noScore: number;
  noScoreWins: number;
  badScore: number;
  tooNew: number;
  /** Lost leads left out because they never were a fit. */ badFit: number;
  wins: number;
  losses: number;
  /** The values that made each lead count as won or lost, with how many leads each stands for. */
  counted: Record<"won" | "lost", { value: string; leads: number }[]>;
  maturity: Maturity | null;
  cutoff: number;
  result: AucResult | null;
  verdict: Verdict;
  /** What counting bad fits as losses does to the answer, when that has to be said beside the verdict. */
  badFitNote: string;
}

const ANY = "any value";

function pick(s: Source, way: Way): Selection {
  const { table: t, map, values, dates, skip } = s,
    lostIn = map.lostColumn ?? -1;
  const maybeLost = (v: string) =>
    way.unsureIsLost === true && !isBlank(v) && !isOpen(v) && !isNo(v) && guessOutcome([v]).won.length === 0;
  const wonSet = new Set(map.won.map((v) => v.toLowerCase())),
    lostSet = new Set(map.lost.map((v) => v.toLowerCase()));
  const said = columnValues(t, map.outcome),
    won = said.map((v) => (map.filledMeansWon ? !isBlank(v) : wonSet.has(v.trim().toLowerCase())));
  // A column that has its own word for open does not need help from another one.
  const settles =
    saysOnlyNo(map) && !said.some(isOpen) ? openColumn(t, [map.score, map.outcome], (i) => won[i]!) : null;

  /** The value that marks a lead as lost, or null when nothing does. */
  const lossOf = (row: string[]): string | null => {
    if (lostIn === EVERYONE_ELSE) return "everyone else";
    const cell = row[lostIn >= 0 ? lostIn : map.outcome] ?? "";
    if (lostIn >= 0 && map.lostFilled) return isBlank(cell) ? null : ANY;
    if (lostIn < 0 && map.filledMeansWon) return "blank";
    const key = isBlank(cell) ? "" : cell.trim().toLowerCase();
    return lostSet.has(key) || maybeLost(cell) ? cell.trim() || "blank" : null;
  };
  const tally = { won: new Map<string, number>(), lost: new Map<string, number>() },
    left = { open: 0, notYet: 0, noScore: 0, noScoreWins: 0, badScore: 0, tooNew: 0, badFit: 0 };
  let kept: { row: number; won: number; by: string }[] = [];
  t.rows.forEach((row, i) => {
    if (skip.has(i)) return;
    const by = won[i] ? (map.filledMeansWon ? ANY : said[i]!.trim()) : lossOf(row);
    if (by === null) left.open++;
    else if (
      !won[i] &&
      ((settles &&
        !settles.decided.has((row[settles.column] ?? "").trim().toLowerCase()) &&
        !maybeLost(row[settles.column] ?? "")) ||
        way.open?.(i))
    )
      left.notYet++;
    else if (!won[i] && way.notBadFits && isBadFit(by)) left.badFit++;
    else if (!Number.isNaN(values[i]!)) kept.push({ row: i, won: Number(won[i]), by });
    else if (noScore(row[map.score] ?? "")) {
      left.noScore++;
      left.noScoreWins += Number(won[i]);
    } else left.badScore++;
  });

  const rows = () => kept.map((k) => k.row),
    outcome = () => kept.map((k) => k.won);
  const age = settling(rows(), outcome(), dates);
  let maturity: Maturity | null = null;
  if (age) {
    const old = kept.filter((k) => dates.created![k.row]! <= age.cutoff),
      setAside = age.young > kept.length * MANY_TOO_NEW;
    maturity = {
      medianDays: age.medianDays,
      p90Days: age.p90Days,
      immatureLeads: age.young,
      setAside,
      matured: result(
        old.map((k) => k.row),
        old.map((k) => k.won),
        values,
        30,
      ),
      everyone: result(rows(), outcome(), values),
    };
    if (setAside) {
      left.tooNew = kept.length - old.length;
      kept = old;
    }
  }
  for (const k of kept) {
    const side = k.won ? tally.won : tally.lost;
    side.set(k.by, (side.get(k.by) ?? 0) + 1);
  }
  const common = (m: Map<string, number>) =>
    [...m].map(([value, leads]) => ({ value, leads })).sort((a, b) => b.leads - a.leads);
  const keep = rows(),
    ended = outcome();
  const on = (d: Float64Array | null) => {
    const x = d && Float64Array.from(keep, (i) => d[i]!);
    return x && x.some((v) => !Number.isNaN(v)) ? x : null;
  };
  const wins = ended.reduce((a, b) => a + b, 0),
    losses = keep.length - wins,
    r = result(keep, ended, values);
  return {
    ...left,
    keep,
    score: Float64Array.from(keep, (i) => values[i]!),
    won: Uint8Array.from(ended),
    created: on(dates.created),
    closed: on(dates.closed),
    settles,
    wins,
    losses,
    counted: { won: common(tally.won), lost: common(tally.lost) },
    maturity,
    cutoff: age?.cutoff ?? Infinity,
    result: r,
    verdict: verdict(r, wins, losses),
    badFitNote: "",
  };
}

/** A gap smaller than this between two readings, in picks out of 100, is not worth a sentence. */
const SAME = 3;

/**
 * Picks the leads that count and gives the verdict on them.
 *
 * Leads marked "Unqualified" or "Junk" are losses, but easy ones. A score that only spots them would look good and still be no
 * help in choosing among real prospects. So a good answer has to hold without them too.
 */
export function select(s: Source, way: Way = {}): Selection {
  const all = pick(s, way);
  const words = all.counted.lost.filter((x) => isBadFit(x.value)),
    marked = listed(words.slice(0, 3).map((x) => `"${x.value}"`)),
    badFits = words.reduce((n, x) => n + x.leads, 0);
  if (!badFits || !all.result || !beatsCoin(all.verdict)) return all;
  const real = pick(s, { ...way, notBadFits: true });
  if (real.losses < MIN_LOSSES || !real.result) {
    if (badFits <= all.losses / 2) return all;
    const who =
      badFits === all.losses ? "Every lost lead" : `All but ${all.losses - badFits} of the lost leads`;
    return {
      ...all,
      verdict: {
        kind: "buyers-untested",
        title: "It spots bad fits. Buyers are untested",
        detail: `${who} here ${badFits === all.losses ? "is" : "are"} marked ${marked}. If that means they were never real prospects, this file cannot show whether the score knows who buys. If your team also uses it for good prospects who said no, the score works.`,
      },
    };
  }
  const n = picks(real.result.auc),
    range = span(real.result.low, real.result.high);
  if (beatsCoin(real.verdict))
    return Math.abs(n - picks(all.result.auc)) < SAME
      ? all
      : {
          ...all,
          badFitNote: `Leads marked ${marked} count as lost here. Without them the score picks the winner ${n} times in 100 (likely range ${range}).`,
        };
  return {
    ...real,
    verdict: {
      kind: "fit-not-buyers",
      title: "It spots bad fits, not buyers",
      detail: `Among leads that were worked and then won or lost, it is ${real.verdict.kind === "backwards" || real.verdict.kind === "too-bad" ? "worse than" : real.verdict.kind === "cannot-tell" ? "not clearly better than" : "no better than"} a coin. It only looks better, with ${picks(all.result.auc)} in 100, when leads marked ${marked} count as lost.`,
    },
  };
}

function result(rows: number[], outcome: number[], values: Float64Array, min = 1): AucResult | null {
  const wins = outcome.reduce((a, b) => a + b, 0);
  return wins >= min && rows.length - wins >= min
    ? auc(
        Float64Array.from(rows, (i) => values[i]!),
        outcome,
      )
    : null;
}

/** How long wins take. Leads younger than nine in ten wins needed have not had a fair chance to be won. */
function settling(
  keep: number[],
  outcome: number[],
  { created, closed, today }: Dates,
): { medianDays: number; p90Days: number; cutoff: number; young: number } | null {
  if (!created || !closed) return null;
  const days = keep
    .filter((i, k) => outcome[k] && closed[i]! >= created[i]! && closed[i]! <= today)
    .map((i) => (closed[i]! - created[i]!) / DAY)
    .sort((a, b) => a - b);
  if (days.length < 20) return null;
  // The file reaches as far as its newest lead or win. An open or lost deal may carry a close date that is only hoped for.
  let last = -Infinity;
  keep.forEach((i, k) => {
    for (const d of outcome[k] ? [created[i]!, closed[i]!] : [created[i]!])
      if (d > last && d <= today) last = d;
  });
  const p90Days = quantile(days, 0.9),
    cutoff = last - p90Days * DAY;
  return {
    medianDays: quantile(days, 0.5),
    p90Days,
    cutoff,
    young: keep.filter((i) => created[i]! > cutoff).length,
  };
}

/** Reads the date columns. One that could be day-first or month-first follows the other when that one is clear. */
export function readBoth(t: Table, map: Mapping, today: number, warnings: string[]): Dates {
  const raw = [map.created, map.outcomeDate].map((c) => (c < 0 ? null : columnValues(t, c)));
  const first = raw.map((r) => r && readDates(r));
  const hint = first.some((d) => d && !d.ambiguous && d.dayFirst);
  const [created, closed] = first.map((d, i) => {
    if (!d) return null;
    if (d.ambiguous && !hint)
      warnings.push(
        `Dates in "${t.headers[i ? map.outcomeDate : map.created]}" could be day-first or month-first. They were read as month-first.`,
      );
    const x = d.ambiguous && hint ? readDates(raw[i]!, true) : d;
    return x.readable > 0 ? x.values : null;
  });
  return { created: created!, closed: closed!, today };
}

/** Rows that list a lead again: exact copies, and other rows with the same ID or email. */
export function repeats(t: Table): { copies: Set<number>; again: Set<number>; column: string } {
  const copies = new Set<number>(),
    again = new Set<number>(),
    seenRows = new Set<string>();
  t.rows.forEach((r, i) => {
    const k = JSON.stringify(r);
    if (seenRows.has(k)) copies.add(i);
    else seenRows.add(k);
  });
  const names = t.headers.map((h) => h.replace(/([a-z])([A-Z])/g, "$1 $2"));
  const different = (c: number) =>
    new Set(
      columnValues(t, c)
        .filter((x) => !isBlank(x))
        .map((x) => x.trim().toLowerCase()),
    ).size;
  // Owner, campaign or product IDs repeat by design, so they do not identify a lead.
  const id = names.findIndex(
    (h, c) =>
      /(^|[ _])(id|uuid|guid|email|e-mail)$/i.test(h) &&
      !/owner|rep|account|company|campaign|user|team|parent|product|plan|source|region|form|list/i.test(h) &&
      different(c) >= t.rows.length * 0.1,
  );
  // Two leads can share a score and a result. Equal rows are copies only when something in them, such as a name, identifies the lead.
  if (id < 0 && !names.some((h, c) => ID_NAME.test(h) && different(c) >= seenRows.size / 2)) copies.clear();
  if (id >= 0) {
    const seen = new Set<string>();
    t.rows.forEach((r, i) => {
      const k = (r[id] ?? "").trim().toLowerCase();
      if (copies.has(i) || isBlank(k)) return;
      if (seen.has(k)) again.add(i);
      else seen.add(k);
    });
  }
  return { copies, again, column: t.headers[id] ?? "" };
}
