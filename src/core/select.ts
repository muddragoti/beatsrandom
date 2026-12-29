import type { AucResult, Mapping, Maturity, Table, Verdict } from "./types.js";
import { auc, aucWithin, midranks } from "./auc.js";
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
import { beatsCoin, MIN_LOSSES, picks, side, span, verdict } from "./verdict.js";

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
  /** Which leads belong to one company, by row. */
  company: Company | null;
  /** The column that says whether anybody ever called a lead. */
  effort: Effort | null;
  /** The column that says how often each lead was called. */
  tries: Tries | null;
}
export interface Tries {
  column: number;
  values: Float64Array;
}
export interface Company {
  name: string;
  ids: Int32Array;
}
export interface Effort {
  column: number;
  called: (row: number) => boolean;
}
/** Another way to read the same file. Each one answers a doubt about it, see doubts.ts. */
export interface Way {
  /** Statuses to count as lost although this tool does not know them. */
  alsoLost?: (value: string) => boolean;
  /** Keep leads without a created date where those too new to judge are left out. */
  keepUndated?: boolean;
  /** Leave out leads that nobody ever called. */
  onlyCalled?: boolean;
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
  /** Leads left out because no date says how old they are. */ undated: number;
  /** Leads left out because nobody ever called them. */ uncalled: number;
  /** Lost leads left out because they never were a fit. */ badFit: number;
  wins: number;
  losses: number;
  /** The values that made each lead count as won or lost, with how many leads each stands for. */
  counted: Record<"won" | "lost", { value: string; leads: number }[]>;
  maturity: Maturity | null;
  cutoff: number;
  result: AucResult | null;
  verdict: Verdict;
  /** Which of the leads that count belong to one company. Null when that is not known, or when each has its own. */
  company: Int32Array | null;
  /** What has to be said beside the verdict about how leads were compared. */
  notes: string[];
}

const ANY = "any value";

const judge = (r: AucResult | null, x: { wins: number; losses: number; company: Int32Array | null }) =>
  verdict(r, x.wins, x.losses, x.company && new Set(x.company).size);

function pick(s: Source, way: Way): Selection {
  const { table: t, map, values, dates, skip } = s,
    lostIn = map.lostColumn ?? -1;
  const maybeLost = (v: string) =>
    !isBlank(v) && !isOpen(v) && !isNo(v) && guessOutcome([v]).won.length === 0 && way.alsoLost?.(v) === true;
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
    left = {
      open: 0,
      notYet: 0,
      noScore: 0,
      noScoreWins: 0,
      badScore: 0,
      tooNew: 0,
      undated: 0,
      uncalled: 0,
      badFit: 0,
    };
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
    else if (way.onlyCalled && s.effort && !s.effort.called(i)) left.uncalled++;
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
    const undated = (k: { row: number }) => Number.isNaN(dates.created![k.row]!),
      setAside = age.young > kept.length * MANY_TOO_NEW,
      old = kept.filter((k) =>
        undated(k) ? way.keepUndated === true : dates.created![k.row]! <= age.cutoff,
      );
    maturity = {
      medianDays: age.medianDays,
      p90Days: age.p90Days,
      immatureLeads: age.young,
      undated: 0,
      setAside,
      matured: result(
        old.map((k) => k.row),
        old.map((k) => k.won),
        s,
        30,
      ),
      everyone: result(rows(), outcome(), s),
    };
    if (setAside) {
      left.tooNew = age.young;
      left.undated = maturity.undated = kept.length - old.length - age.young;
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
    r = result(keep, ended, s),
    ids = s.company && Int32Array.from(keep, (i) => s.company!.ids[i]!),
    company = ids && new Set(ids).size < keep.length ? ids : null;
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
    verdict: judge(r, { wins, losses, company }),
    company,
    notes: [],
  };
}

/** Replaces each score by its place, between 0 and 1, among the scores of its group. */
function placeWithin(score: Float64Array, group: number[]): Float64Array {
  const rows = new Map<number, number[]>(),
    out = new Float64Array(score.length);
  group.forEach((g, i) => {
    const r = rows.get(g);
    if (r) r.push(i);
    else rows.set(g, [i]);
  });
  for (const r of rows.values())
    midranks(r.map((i) => score[i]!)).forEach((place, k) => (out[r[k]!] = (place - 0.5) / r.length));
  return out;
}

/** Below this, the gap between the two ways to compare is no accident. */
const SURE = 0.01;

/**
 * Compares each lead with others created in the same month when that changes the answer or the figure. A rep chooses between leads that are
 * there at the same time. Each score is then replaced by its place among the scores of its month.
 */
function byMonth(x: Selection): Selection {
  if (!x.created || !x.result) return x;
  const month = Array.from(x.created, (t) => {
      const d = new Date(t);
      return Number.isNaN(t) ? -1 : d.getUTCFullYear() * 12 + d.getUTCMonth();
    }),
    own = aucWithin(x.score, x.won, month, x.company);
  if (!own || own.pValue >= SURE) return x;
  const v = judge(own.result, x);
  if (side(v) === side(x.verdict) && Math.abs(picks(own.result.auc) - picks(x.result.auc)) < SAME) return x;
  return {
    ...x,
    score: placeWithin(x.score, month),
    result: own.result,
    verdict: v,
    notes: [
      `Scores or win rates changed over time in this file. So each lead was compared with others created in the same month, which is the choice a rep has. Across all months at once the score would seem to pick the winner ${picks(x.result.auc)} times in 100.`,
    ],
  };
}

/**
 * A lead that nobody called could not be won. When reps call high scores first, low scores lose for that reason alone, and any
 * score looks good. So where a column says who was called, the answer has to hold among those leads.
 */
function amongCalled(s: Source, way: Way): Selection {
  const all = byMonth(pick(s, way));
  if (!s.effort || way.onlyCalled || !all.result) return all;
  const called = byMonth(pick(s, { ...way, onlyCalled: true })),
    lostUncalled = all.losses - called.losses,
    column = `"${s.table.headers[s.effort.column]}"`;
  // Were many won without a call, the column would be about something else.
  if (lostUncalled < all.losses * UNCALLED || all.wins - called.wins > all.wins * UNCALLED) return all;
  if (called.losses < MIN_LOSSES || !called.result)
    return !beatsCoin(all.verdict)
      ? all
      : {
          ...all,
          verdict: {
            kind: "buyers-untested",
            title: "Most lost leads were never called",
            detail: `Going by ${column}, nobody called ${lostUncalled.toLocaleString("en-US")} of the ${all.losses.toLocaleString("en-US")} lost leads. If reps call high scores first, low scores lose because of that, whatever the score is worth. Call some low scores too, and check again.`,
          },
        };
  const n = picks(called.result.auc);
  if (beatsCoin(all.verdict) && !beatsCoin(called.verdict))
    return {
      ...called,
      verdict: {
        kind: "called-not-buyers",
        title: "It follows who was called, not who buys",
        detail: `Among leads that somebody called, it is ${called.verdict.kind === "backwards" || called.verdict.kind === "too-bad" ? "worse than" : called.verdict.kind === "cannot-tell" ? "not clearly better than" : "no better than"} a coin. It only looks better, with ${picks(all.result.auc)} in 100, when leads that nobody called count as lost.`,
      },
    };
  return {
    ...called,
    notes: [
      ...called.notes,
      `Going by ${column}, nobody called ${lostUncalled.toLocaleString("en-US")} lost leads, so they had no chance to be won. They are left out.${Math.abs(n - picks(all.result.auc)) < SAME ? "" : ` With them the score would seem to pick the winner ${picks(all.result.auc)} times in 100.`}`,
    ],
  };
}
/** Fewer uncalled leads than this share are not worth a second reading. */
const UNCALLED = 0.1;

/** A gap smaller than this between two readings, in picks out of 100, is not worth a sentence. */
const SAME = 3;

/**
 * Picks the leads that count and gives the verdict on them.
 *
 * Leads marked "Unqualified" or "Junk" are losses, but easy ones. A score that only spots them would look good and still be no
 * help in choosing among real prospects. So a good answer has to hold without them too.
 */
export function select(s: Source, way: Way = {}): Selection {
  const x = amongProspects(s, way);
  if (!s.tries || !beatsCoin(x.verdict)) return x;
  // Bad fits score low and are dropped after one call. That is no sign of unequal effort.
  return sameEffort(
    s,
    x,
    x.counted.lost.some((v) => isBadFit(v.value))
      ? byMonth(pick(s, { ...way, notBadFits: true, onlyCalled: way.onlyCalled || x.uncalled > 0 }))
      : x,
  );
}

/** High and low scores among lost leads were called unequally often if calls alone tell them apart this well. */
const UNEQUAL = 0.6;
/** With more different numbers of calls than this, leads are compared within fifths. */
const EACH_NUMBER = 8;

/**
 * Leads that are called more often win more often. If reps call high scores more, any score looks good. Won leads get more calls
 * because they go on, so only the lost ones can show whether effort followed the score. If it did, the answer has to hold among
 * leads that were called about as often.
 */
function sameEffort(s: Source, said: Selection, x: Selection): Selection {
  const calls = x.keep.map((i) => s.tries!.values[i]!),
    lost = x.keep.map((_, i) => i).filter((i) => !x.won[i] && !Number.isNaN(calls[i]!)),
    third = Math.floor(lost.length / 3);
  if (!x.result || x.losses < MIN_LOSSES || third < MIN_LOSSES / 2) return said;
  lost.sort((a, b) => x.score[a]! - x.score[b]!);
  const low = lost.slice(0, third).map((i) => calls[i]!),
    high = lost.slice(-third).map((i) => calls[i]!),
    apart = auc([...low, ...high], [...low.map(() => 0), ...high.map(() => 1)]);
  if (apart.low <= UNEQUAL) return said;
  const few = new Set(calls).size <= EACH_NUMBER,
    place = midranks(calls),
    band = calls.map((c, i) =>
      Number.isNaN(c) ? -1 : few ? c : Math.min(4, Math.floor(((place[i]! - 0.5) / calls.length) * 5)),
    ),
    own = aucWithin(x.score, x.won, band, x.company);
  if (!own) return said;
  const v = judge(own.result, x),
    middle = (a: number[]) =>
      quantile(
        [...a].sort((p, q) => p - q),
        0.5,
      ),
    name = `"${s.table.headers[s.tries!.column]}"`,
    gap = `Among lost leads, the best-scored third has ${middle(high)} as its middle figure in ${name}, and the worst-scored third has ${middle(low)}.`;
  if (beatsCoin(v))
    return Math.abs(picks(own.result.auc) - picks(said.result!.auc)) < SAME
      ? said
      : {
          ...said,
          notes: [
            ...said.notes,
            `${gap} More effort wins more leads, whatever the score. Among leads worked about as much, the score picks the winner ${picks(own.result.auc)} times in 100 (likely range ${span(own.result.low, own.result.high)}).`,
          ],
        };
  return {
    ...x,
    score: placeWithin(x.score, band),
    result: own.result,
    verdict: {
      kind: "called-not-buyers",
      title: "Effort may explain it, not the score",
      detail: `${gap} Among leads worked about as much, the score is ${side(v) === "worse" ? "worse than" : v.kind === "cannot-tell" ? "not clearly better than" : "no better than"} a coin. It only looks better, with ${picks(said.result!.auc)} in 100, when effort is ignored.`,
    },
  };
}

function amongProspects(s: Source, way: Way): Selection {
  const all = amongCalled(s, way);
  // Whatever was left out above stays out below.
  if (all.uncalled) way = { ...way, onlyCalled: true };
  const words = all.counted.lost.filter((x) => isBadFit(x.value)),
    marked = listed(words.slice(0, 3).map((x) => `"${x.value}"`)),
    badFits = words.reduce((n, x) => n + x.leads, 0);
  if (!badFits || !all.result || !beatsCoin(all.verdict)) return all;
  const real = byMonth(pick(s, { ...way, notBadFits: true }));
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
          notes: [
            ...all.notes,
            `Leads marked ${marked} count as lost here. Without them the score picks the winner ${n} times in 100 (likely range ${range}).`,
          ],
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

function result(rows: number[], outcome: number[], s: Source, min = 1): AucResult | null {
  const wins = outcome.reduce((a, b) => a + b, 0);
  return wins >= min && rows.length - wins >= min
    ? auc(
        Float64Array.from(rows, (i) => s.values[i]!),
        outcome,
        s.company && rows.map((i) => s.company!.ids[i]!),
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
