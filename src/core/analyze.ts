import type { AucResult, CalibrationBin, Mapping, Report, Segment, Table, Verdict, Versus } from "./types.js";
import { auc, comparePaired } from "./auc.js";
import { challenge } from "./challenger.js";
import {
  columnValues,
  couldPlayAPart,
  detectMapping,
  distinct,
  EVERYONE_ELSE,
  hasDates,
  isRank,
  isScoreName,
  saysOneIsBest,
  saysOnlyNo,
  tellsOutcome,
  unreadDates,
  unreadScore,
} from "./columns.js";
import { InputError } from "./csv.js";
import { findDoubts, unsureIn } from "./doubts.js";
import { readField } from "./fields.js";
import { bySegment, changePoint, overTime, weeksIn } from "./groups.js";
import { findLeaks } from "./leaks.js";
import { bands, calibration, capacityCurve } from "./lift.js";
import { moneyInTopFifth } from "./money.js";
import type { Rebuilt } from "./history.js";
import { nextStep } from "./next.js";
import { companies, perhapsCompany, effort, keepsGrowing, tellsMore, tries } from "./related.js";
import {
  beforeFloor,
  groupsOf,
  isOrigin,
  monthsOf,
  pilesOf,
  placeWithin,
  readBoth,
  repeats,
  select,
  type Selection,
  type Source,
} from "./select.js";
import { listed } from "./share.js";
import { topOnly } from "./top.js";
import { isBlank, readScores } from "./values.js";
import {
  beatsCoin,
  FEW_COMPANIES,
  FAR,
  MIN_LOSSES,
  MIN_WINS,
  picks,
  side,
  span,
  verdict,
} from "./verdict.js";

export interface Options {
  mapping?: Partial<Mapping>;
  seed?: number;
  resamples?: number;
  /** The day the file is read, in milliseconds since 1970. Dates after it have not happened yet. Now, unless given. */
  today?: number;
  /** What `rebuild` did to the table, so that the report can say so. */
  rebuilt?: Rebuilt;
}

/** A score out of 10, 20 or 50 is not a percentage. One that never passes this is not taken for a chance of winning. */
const LIKE_PERCENT = 50;
const NOT_PREDICTORS = /(^|[ _])(owner|rep|assigned|assignee)([ _]|$)/i;
/** Below this, a difference between older and newer leads is taken to be real. */
const SURE = 0.01,
  /** Several moments are tried when looking for the one where a score changed. */
  SURE_OF_MANY = 0.002;
/** Won leads without a date, as a share of all won ones, that cannot change much. */
const FEW_UNDATED = 0.02;
/** With fewer leads for each company than this, they hardly change a range. */
const COLLEAGUES = 1.1;
const count = (n: number) => n.toLocaleString("en-US");

/**
 * Leads whose score or date is a formula without a result would count as leads without one. And with its cells blank, a column
 * may have lost its part to another one, or say nothing where it would have changed the answer. So its name decides.
 * Any other column is read as blank. Its names are returned, for a remark.
 */
function refuseUnsolved(t: Table, map: Mapping, found: Mapping, own: Partial<Mapping> = {}): string[] {
  const parts = [
      map.score,
      map.outcome,
      map.created,
      map.outcomeDate,
      map.segment,
      map.company ?? -1,
      map.lostColumn ?? -1,
      map.versus ?? -1,
    ],
    // The page sends every part along. Only one that differs from what was found is a person's choice.
    chosen = (part: keyof Mapping) => own[part] !== undefined && own[part] !== found[part],
    missing = map.score < 0 || map.outcome < 0,
    needed = (h: string) => {
      const c = t.headers.indexOf(h);
      return missing || parts.includes(c) || couldPlayAPart(t, c, map, chosen) || tellsMore(t, c);
    },
    unsolved = t.unsolved ?? [],
    names = unsolved.filter(needed);
  if (names.length)
    throw new InputError(
      `${listed(names.map((n) => `"${n}"`))} ${names.length > 1 ? "hold" : "holds"} formulas without a result, as files written by a script often do. Open the workbook in Excel or another spreadsheet program, save it, and try again. If you do not need ${names.length > 1 ? "these columns, delete them" : "this column, delete it"}.`,
    );
  return unsolved;
}

export function analyze(file: Table, options: Options = {}): Report {
  const found = detectMapping(file),
    map: Mapping = { ...found, ...options.mapping },
    table = createdSince(file, map),
    before = file.rows.length - table.rows.length;
  const blank = refuseUnsolved(file, map, found, options.mapping);
  // A choice made by a person settles which column it is.
  if (options.mapping?.outcome !== undefined) {
    if (!options.mapping.rivals) map.rivals = [];
    if (options.mapping.weak === undefined) map.weak = false;
    if (options.mapping.lostColumn === undefined) map.lostColumn = -1;
    if (options.mapping.lostFilled === undefined) map.lostFilled = false;
  }
  if (options.mapping?.score !== undefined && !options.mapping.scoreRivals) map.scoreRivals = [];
  // The one it is compared with is no rival for its place. Any other still is.
  if (map.versus !== undefined && map.scoreRivals)
    map.scoreRivals = map.scoreRivals.filter((c) => c !== map.versus);
  const list = table.headers.join(", ");
  const unread = map.score < 0 && unreadScore(table);
  if (unread)
    throw new InputError(
      `"${unread.column}" sounds like your score, but "${unread.example}" could not be read as one. Write scores as plain numbers, or as grades from A to F, and try again.`,
    );
  if (map.score < 0)
    throw new InputError(
      `No score column was found. Columns in this file: ${list}. Choose the one that holds your lead score.`,
    );
  if (map.outcome < 0)
    throw new InputError(
      `No outcome column was found. Columns in this file: ${list}. Choose the one that says whether each lead was won.`,
    );
  if (map.score === map.outcome) throw new InputError("The score and the outcome cannot be the same column.");
  const outcomeName = table.headers[map.outcome]!;
  if (!map.filledMeansWon && map.won.length === 0)
    throw new InputError(
      `Nothing in "${outcomeName}" is recognised as a win. It holds ${examples(columnValues(table, map.outcome))}. Choose which of them mean won.`,
    );
  if (!map.filledMeansWon && map.lost.length === 0 && !map.lostFilled && map.lostColumn !== EVERYONE_ELSE)
    throw new InputError(
      `Nothing in "${outcomeName}" is marked as a loss, so this file does not say which leads were lost. ${
        /life ?cycle/i.test(outcomeName) && !table.headers.some((h) => /lead.?status/i.test(h))
          ? `HubSpot keeps that in "Lead Status". Add that column to your export and try again.`
          : "Choose which values mean lost, or the column where lost leads are marked."
      }`,
    );

  const warnings = [...table.warnings];
  if (blank.length)
    warnings.push(
      `${listed(blank.map((n) => `"${n}"`))} ${blank.length > 1 ? "hold" : "holds"} formulas without a result, so ${blank.length > 1 ? "they were" : "it was"} read as blank. That does not change the answer.`,
    );
  const scoreRaw = columnValues(table, map.score);
  const scores = readScores(scoreRaw, table.delimiter);
  const { copies, again, column: idName } = repeats(table);
  const taken = [map.score, map.outcome, map.created, map.outcomeDate, map.lostColumn ?? -1];
  const source: Source = {
    table,
    map,
    values: scores.values,
    dates: readBoth(table, map, options.today ?? Date.now(), warnings),
    skip: copies,
    company: companies(table, map.company),
    effort: effort(table, taken),
    tries: tries(table, taken),
  };
  const main = select(source);
  const doubts = findDoubts(source, main, scores, { rows: again, column: idName });
  warnings.push(...doubts.notes);

  const { keep, score, won, created, closed, cutoff, maturity, wins, losses, company } = main,
    name = (i: number) => table.headers[i] ?? null,
    lostIn = map.lostColumn ?? -1;
  const excluded = [
    { reason: "created before the day you chose, or without a created date", count: before },
    {
      reason:
        lostIn >= 0
          ? `neither won, nor marked as lost in "${name(lostIn)}"`
          : "still open, or an outcome you did not count",
      count: main.open,
    },
    { reason: `still open, going by "${name(main.settles?.column ?? -1)}"`, count: main.notYet },
    { reason: "marked as a bad fit, so never a real prospect", count: main.badFit },
    { reason: "a score that many lost and few won leads have", count: main.floor },
    { reason: "no score", count: main.noScore },
    { reason: "score could not be read", count: main.badScore },
    { reason: "an exact copy of another row", count: copies.size },
    { reason: "too new to judge", count: main.tooNew },
    { reason: "no created date, so perhaps too new to judge", count: main.undated },
    { reason: "never called", count: main.uncalled },
  ].filter((e) => e.count > 0);
  if (main.noScore > table.rows.length * 0.1)
    warnings.push(
      `${count(main.noScore)} finished leads had no score, and ${count(main.noScoreWins)} of them were won. They are not in the result, so it describes scored leads only.`,
    );
  warnings.push(...unsureValues(source, main));
  const distinctScores = new Set(score).size,
    header = name(map.score)!,
    short = distinctScores <= 5 && score.length > 0 && scores.values.every((v) => !(v < 1 || v > 5)),
    rank = scores.kind === "number" && (isRank(header, distinctScores) || saysOneIsBest(header) || short);
  if (rank && main.result && main.verdict.kind !== "backwards" && main.verdict.kind !== "too-bad")
    warnings.push(
      `A higher "${name(map.score)}" was read as better. If 1 is your best, the score is backwards.`,
    );
  const missing = missingDates(table, map);
  if (missing) warnings.push(missing);
  const alone = company && main.result && auc(score, won).se,
    crowd = alone ? Math.max(1, (main.result!.se / alone) ** 2) : 1;
  if (map.company !== undefined && map.company >= 0 && !source.company)
    warnings.push(
      `"${name(map.company)}" was chosen as the company of each lead, but it does not show that any two leads belong together. So each lead counts on its own.`,
    );
  const few = map.company === undefined && !source.company && perhapsCompany(table);
  if (few)
    warnings.push(
      `"${few.name}" holds only ${few.different} different values, so it was not taken for the company of each lead. If it is that, choose it.`,
    );
  const firms = company && new Set(company).size;
  if (main.verdict.title === FEW_COMPANIES)
    warnings.push(
      `"${source.company!.name}" was read as the company of each lead. If it holds something else, such as your own entities, choose another one or none.`,
    );
  if (firms && keep.length / firms >= COLLEAGUES && crowd > 1)
    warnings.push(
      `The ${count(keep.length)} leads come from ${count(firms)} companies, going by "${source.company!.name}". Colleagues tend to be won or lost together, so the likely ranges are wider than for as many strangers.`,
    );
  if (distinctScores === 1) warnings.push("Every lead has the same score, so it cannot rank anything.");

  const { cohorts, trend } = overTime(score, won, created, maturity?.setAside ? Infinity : cutoff, company);
  const moved = !doubts.open.length && trend !== null && trend.pValue < SURE && changed(trend, main);
  if (moved) doubts.open.push(moved);
  const turn = changePoint(score, won, created, maturity?.setAside ? Infinity : cutoff, company),
    turned = !doubts.open.length && turn && turn.pValue < SURE_OF_MANY ? changed(turn, main, turn) : null;
  if (turned) doubts.open.push(turned);
  if (map.created < 0 && !hasDates(table) && beatsCoin(main.verdict))
    warnings.push(
      "This file has no dates. Where scores and win rates both rose over the years, a useless score looks good. Add the date each lead was created to rule that out.",
    );

  // The scores as they are written. Those in `score` may stand for a place among the scores of one month.
  const raw = Float64Array.from(keep, (i) => scores.values[i]!);
  const lowest = rank || (scores.kind !== "number" && scores.kind !== "percent") ? null : cutOff(raw),
    cutAt = lowest !== null && scores.values.some((v) => v < lowest) ? null : lowest;

  // Only a date says whether a deal was won before the day whose score was put back.
  const undatedWins = won.reduce((a, w, i) => a + (w && Number.isNaN(closed?.[i] ?? NaN) ? 1 : 0), 0),
    rebuilt = options.rebuilt && {
      ...options.rebuilt,
      certain: options.rebuilt.certain && undatedWins <= FEW_UNDATED * wins,
    };
  if (map.versus === map.score)
    warnings.push(
      `"${name(map.score)}" was chosen twice. To compare two scores, choose two different columns.`,
    );

  const base = {
    version: 1 as const,
    rowsRead: file.rows.length,
    leads: keep.length,
    wins,
    losses,
    counted: main.counted,
    caveats: [
      assumedLost(source, main),
      doubts.open.length ? "" : uncounted(source, main),
      cutAt === null
        ? ""
        : `No lead here scores below ${cutAt}. If lower ones were left out of the file, the score looks weaker than it is, because its easiest calls are missing.`,
      rebuilt && !rebuilt.certain
        ? `For ${undatedWins === wins ? "no" : `${count(undatedWins)} of ${count(wins)}`} won ${undatedWins === wins ? "lead does the file say" : "leads the file does not say"} on which day it was won. Deals won ${rebuilt.days === 1 ? "on the first day" : `in the first ${rebuilt.days} days`} may still be in, with a score that already knew. Add the date, in HubSpot "Became a Customer Date", and check again.`
        : "",
      ...main.notes,
    ].filter(Boolean),
    excluded,
    columns: {
      score: name(map.score),
      outcome: name(map.outcome),
      lost: name(lostIn),
      created: name(map.created),
      closed: name(map.outcomeDate),
      segment: name(map.segment),
      company: company ? source.company!.name : null,
      calls: name(source.tries?.column ?? source.effort?.column ?? -1),
    },
    growing: [] as string[],
    top: null,
    cutAt,
    versus: null as Versus | null,
    rebuilt: rebuilt ?? null,
    scoreKind: scores.kind,
    distinctScores,
    warnings,
  };
  const used = new Set([map.score, map.outcome, lostIn, map.created, map.outcomeDate, map.versus ?? -1]),
    enough = main.verdict.kind !== "not-enough-data",
    // A score that changed leaves no doubt about who was won, so the other columns can still be looked at.
    readable = enough && (!doubts.open.length || Boolean(moved || turned));
  const fields = readable
    ? table.headers
        .map((h, i) => ({ h, i }))
        .filter((c) => !used.has(c.i))
        .map((c) =>
          readField(
            c.h,
            keep.map((i) => table.rows[i]![c.i] ?? ""),
            table.delimiter,
          ),
        )
    : [];
  const leaks = readable
    ? findLeaks(fields, won, closed, new Set(table.headers.filter((_, i) => tellsOutcome(table, i))))
    : [];
  if (doubts.open.length) {
    return {
      ...base,
      caveats: [],
      result: null,
      verdict: {
        kind: "unclear",
        title: doubts.open[0]!.title,
        detail: doubts.open.map((d) => d.detail).join(" "),
      },
      next: "",
      exceptions: [],
      money: null,
      bands: [],
      bandsAre: "values",
      capacity: [],
      calibration: null,
      cohorts: moved || turned ? cohorts : [],
      cohortTrend: moved ? trend : null,
      maturity: null,
      weeks: weeksIn(created),
      segments: [],
      segmentsLeftOut: 0,
      leaks,
      challenger: null,
      challengerSkipped: null,
    };
  }

  const top =
    ["no-better", "cannot-tell", "barely"].includes(main.verdict.kind) && !rank && cutAt === null
      ? topOnly(score, won, company)
      : null;
  const labels = new Map<number, string>();
  keep.forEach((i) => {
    const s = scores.values[i]!;
    if (!labels.has(s)) labels.set(s, scoreRaw[i]!.trim());
  });
  // Where scores stand for a place among others, the number itself is gone.
  const replaced = score.some((s, k) => s !== raw[k]),
    order = [...new Set(score)].sort((a, b) => b - a);
  const band =
    keep.length > 0
      ? bands(
          score,
          won,
          (s) =>
            replaced
              ? `Level ${order.indexOf(s) + 1}${s === order[0] ? ", best" : ""}`
              : scores.kind === "number"
                ? `Score ${labels.get(s)}`
                : labels.get(s)!,
          crowd,
        )
      : { bands: [], are: "values" as const };

  if (enough && map.versus !== undefined && map.versus >= 0 && map.versus !== map.score) {
    base.versus = against(source, main, map.versus, options.rebuilt !== undefined);
    if (!base.versus)
      warnings.push(
        `"${name(map.versus)}" could not be compared: too few of these leads have a score there.`,
      );
  }

  const leaky = new Set(leaks.map((l) => l.column));
  const candidates = fields.filter(
    (f) =>
      (f.kind === "number" || f.kind === "category") &&
      !leaky.has(f.name) &&
      !NOT_PREDICTORS.test(f.name) &&
      !isScoreName(f.name) &&
      f.name !== table.headers[main.settles?.column ?? -1] &&
      f.name !== base.columns.calls,
  );
  const usable = candidates.filter((f) => !keepsGrowing(f.name));
  const challenger = enough
    ? challenge(usable, main.own ?? score, won, created, cutoff, options.seed, company)
    : "There are not enough results yet.";
  const groups =
    map.segment >= 0 && enough
      ? bySegment(
          score,
          won,
          keep.map((i) => table.rows[i]![map.segment] ?? ""),
          company,
        )
      : { segments: [], segmentsLeftOut: 0 };
  const report: Report = {
    ...base,
    result: main.result,
    ...exceptFor(
      main.verdict.kind === "backwards" && rank
        ? rankVerdict(name(map.score)!, main.result!)
        : withTop(main.verdict, top, main.result),
      // Inside a band of scores any score has little left to tell apart. That is no failing of one team.
      main.banded ? [] : groups.segments,
      name(map.segment) ?? "",
    ),
    next: "",
    top,
    money: enough ? moneyInTopFifth(table, keep, main.own ?? score, won, options.seed, company) : null,
    bands: band.bands,
    bandsAre: band.are,
    capacity: main.result
      ? capacityCurve(main.own ?? score, won, options.seed, options.resamples, company)
      : [],
    calibration: enough ? maybeCalibrate(raw, won, scores.kind, table.headers[map.score]!, crowd) : null,
    cohorts,
    cohortTrend: trend,
    maturity,
    weeks: weeksIn(created),
    ...groups,
    leaks,
    challenger: typeof challenger === "string" ? null : challenger,
    challengerSkipped: typeof challenger === "string" ? challenger : null,
    growing: candidates.filter((f) => keepsGrowing(f.name)).map((f) => f.name),
  };
  return { ...report, next: nextStep(report) };
}

/** The most common values of a column, for a message that asks to choose among them. */
function examples(cells: string[]): string {
  const all = [...distinct(cells, Infinity)]
    .sort((a, b) => b[1] - a[1])
    .map(([v]) => (v ? `"${v}"` : "blanks"));
  return listed(all.length > 8 ? [...all.slice(0, 8), `${all.length - 8} more values`] : all);
}

/** One way to compare two scores more closely than over all leads at once. */
interface Look {
  /** How it compares them, as the start of a sentence. */
  how: string;
  a: ArrayLike<number>;
  b: ArrayLike<number>;
  won: number[];
  firms: number[] | null;
}

/**
 * The comparisons that a lead has to survive. What flatters a single score flatters it here too: scores that were cleared for lost
 * leads, points for a region that wins more, and scores that rose over a year in which more was won.
 */
function looks(s: Source, base: Selection, rows: number[], a: number[], b: number[], won: number[]): Look[] {
  const cleared = new Set<number>();
  for (const x of [a, b]) {
    const piles = new Set(pilesOf(x, won).map((p) => p.value));
    x.forEach((v, i) => piles.has(v) && cleared.add(i));
  }
  const kept = rows.map((_, i) => i).filter((i) => !cleared.has(i)),
    of = <T>(x: ArrayLike<T>) => kept.map((i) => x[i]!),
    firms = base.company && of(rows.map((k) => base.company![k]!)),
    w = of(won),
    out: Look[] = [];
  const without = cleared.size
    ? `Without the ${count(cleared.size)} leads that have a score many lost and few won leads share`
    : "";
  if (without) out.push({ how: without, a: of(a), b: of(b), won: w, firms });
  const within = (group: number[] | null, how: string) => {
    if (!group || new Set(group).size < 2) return;
    const place = (x: number[]) => placeWithin(Float64Array.from(of(x)), group);
    out.push({ how, a: place(a), b: place(b), won: w, firms });
  };
  const leads = of(rows).map((k) => base.keep[k]!);
  within(
    base.created && monthsOf(Float64Array.from(of(rows), (k) => base.created![k]!)),
    "Among leads created in the same month",
  );
  const by = s.table.headers[s.map.segment] ?? "";
  // A better score may well be better because it knows what a demo request is worth.
  if (!isOrigin(by)) within(groupsOf(s, leads), `Among leads with the same "${by}"`);
  return out;
}

/**
 * Judges another score on the leads that have both. The one that is ahead has to pass every check that a score on its own has to
 * pass, and to stay ahead in every closer comparison. Otherwise a score that was cleared for lost leads would beat an honest one.
 */
function against(s: Source, main: Selection, column: number, rebuilt: boolean): Versus | null {
  const { table: t, map } = s,
    base = main.floor ? beforeFloor(s) : main,
    { keep, won, company } = base,
    read = readScores(columnValues(t, column), t.delimiter).values,
    rows = [...keep.keys()].filter((k) => !Number.isNaN(read[keep[k]!]!)),
    w = rows.map((k) => won[k]!),
    wins = w.reduce((x, y) => x + y, 0),
    firms = company && rows.map((k) => company[k]!);
  if (wins < MIN_WINS || rows.length - wins < MIN_LOSSES) return null;
  // Where 1 is the best, a good score looks backwards. Two scores can only be compared when both point the same way.
  const turned: string[] = [];
  const pointing = (c: number, values: number[]) => {
    const name = t.headers[c]!,
      different = new Set(values).size,
      small = different <= 5 && values.every((v) => v >= 1 && v <= 5);
    if (!(isRank(name, different) || saysOneIsBest(name) || small) || auc(values, w, firms).high >= 0.5)
      return values;
    turned.push(name);
    return values.map((v) => -v);
  };
  const a = pointing(
      map.score,
      rows.map((k) => s.values[keep[k]!]!),
    ),
    b = pointing(
      column,
      rows.map((k) => read[keep[k]!]!),
    ),
    d = comparePaired(a, b, w, firms),
    ahead = d.pValue >= SURE_ENOUGH ? null : d.difference > 0 ? "other" : "score",
    closer = looks(s, base, rows, a, b, w);
  const says = (x: Look) => {
    const n = x.won.reduce((p, q) => p + q, 0);
    return n < MIN_WINS || x.won.length - n < MIN_LOSSES
      ? `${x.how}, too few are left to compare.`
      : `${x.how}, it is ${picks(auc(x.a, x.won).auc)} in 100 for "${t.headers[map.score]}" and ${picks(auc(x.b, x.won).auc)} for "${t.headers[column]}".`;
  };
  let doubt: string;
  if (ahead) {
    // The leads that have both, with the scores of the one that is ahead.
    const values = new Float64Array(t.rows.length).fill(NaN),
      lead = ahead === "other" ? b : a;
    rows.forEach((k, i) => (values[keep[k]!] = lead[i]!));
    const alone = select({
      ...s,
      map: { ...map, score: ahead === "other" ? column : map.score },
      values,
    }).verdict;
    const fails = closer.find((x) => {
      const n = x.won.reduce((p, q) => p + q, 0);
      if (n < MIN_WINS || x.won.length - n < MIN_LOSSES) return true;
      const e = comparePaired(x.a, x.b, x.won, x.firms);
      return e.pValue >= SURE_ENOUGH || e.difference > 0 !== (ahead === "other");
    });
    doubt = !beatsCoin(alone) ? `${alone.title}. ${alone.detail}` : fails ? says(fails) : "";
  } else {
    const far = (x: Look) =>
      [
        [x.a, a],
        [x.b, b],
      ].some(([now, then]) => Math.abs(auc(now!, x.won).auc - auc(then!, w).auc) >= WORTH_SAYING);
    const other = closer.find(far);
    doubt = other ? says(other) : "";
  }
  return {
    column: t.headers[column]!,
    leads: rows.length,
    score: auc(a, w, firms),
    other: auc(b, w, firms),
    difference: d.difference,
    differenceLow: d.low,
    differenceHigh: d.high,
    pValue: d.pValue,
    ahead,
    better: ahead && !rebuilt && !doubt ? ahead : null,
    doubt: rebuilt ? "" : doubt,
    turned,
  };
}
/** Below this, one score is ahead of another by more than chance. */
const SURE_ENOUGH = 0.05,
  /** A closer look that moves neither figure this much is not worth a sentence. */
  WORTH_SAYING = 0.03;

/** Leads with a status nobody explained, as a share of the lost ones, from which on they can change the win rates. */
const MANY_UNSURE = 0.05;

/** Leads set aside for a status the tool does not know can leave the verdict alone and still double the win rates. */
function uncounted(s: Source, main: Selection): string {
  const { map } = s,
    lostIn = map.lostColumn ?? -1;
  if (map.lostFilled || lostIn === EVERYONE_ELSE || (map.filledMeansWon && lostIn < 0)) return "";
  const top =
      lostIn >= 0 ? unsureIn(s, main.settles, lostIn) : unsureIn(s, main.settles, map.outcome, () => false),
    n = top.reduce((a, x) => a + x.n, 0);
  if (!main.losses || n < MANY_UNSURE * main.losses) return "";
  const rate = (x: Selection) => bands(x.score, x.won, String).bands.at(0),
    all = select({ ...s, map: { ...map, lost: [...map.lost, ...top.map((x) => x.label.toLowerCase())] } }),
    [now, then] = [main, all].map((x) => ({
      top: rate(x)?.rate ?? 0,
      every: x.wins / (x.wins + x.losses),
    }));
  const pc = (x: number) => `${Math.round(x * 100)}%`;
  return `${count(n)} leads marked ${listed(top.slice(0, 3).map((x) => `"${x.label}"`))}${top.length > 3 ? " and other words" : ""} count as neither won nor lost. If they were lost, ${pc(then!.every)} of leads were won, not ${pc(now!.every)}, and ${pc(then!.top)} of the best-scored ones, not ${pc(now!.top)}. Say which they are and check again.`;
}

/** A cut-off this low on the scale, or one in a small file, is not worth a sentence. */
const LOW = 0.2,
  SOME = 100;

/**
 * Finds the cut-off when a file holds only leads above one, such as deals made from the leads that scored enough. Scores thin out
 * towards their lowest value, unless something cut them off there.
 */
function cutOff(score: Float64Array): number | null {
  const sorted = Float64Array.from(score).sort(),
    n = sorted.length,
    min = sorted[0]!,
    max = sorted[n - 1]!;
  if (n < SOME || new Set(sorted).size <= 10) return null;
  const top = max <= 1 ? 1 : max <= 100 ? 100 : max,
    below = (x: number) => sorted.filter((s) => s < x).length / n;
  // Where every lead starts out with the same points, many sit exactly on the lowest score.
  const pile = sorted.filter((s) => s === min).length / n;
  return min >= LOW * top && below(min + (max - min) / 10) >= 0.07 && pile < 0.15 ? min : null;
}

/**
 * Scores are replaced and tuned. When the newer half of the leads would get another answer than the whole file does, the
 * whole file describes a score that is no longer there.
 */
function changed(
  { early, late }: NonNullable<Report["cohortTrend"]>,
  main: Selection,
  turn?: { since: number; share: number },
): { title: string; detail: string } | null {
  const far = main.result !== null && Math.abs(picks(late.auc) - picks(main.result.auc)) >= FAR;
  if (!far && side(verdict(late, late.wins, late.losses)) === side(main.verdict)) return null;
  const say = (x: AucResult) => `${picks(x.auc)} times in 100 (likely range ${span(x.low, x.high)})`;
  if (turn) {
    const day = new Date(turn.since).toISOString().slice(0, 10),
      n = Math.round(turn.share * 100);
    return {
      title: "The score changed over time",
      detail: `Among the newest ${n}% of leads, those since ${day}, it picks the winner ${say(late)}. Before that it was ${say(early)}. One verdict for both would be wrong. Choose the day the score last changed under "Only leads created since", or ${day} if you do not know it, and check again.`,
    };
  }
  return {
    title: "The score changed over time",
    detail: `Among the older half of leads it picks the winner ${say(early)}. Among the newer half it is ${say(late)}. One verdict for both would be wrong. Choose the day the score last changed under "Only leads created since", and check again.`,
  };
}

/** The file without leads from before the day a person chose, such as the day the score was changed. */
function createdSince(t: Table, map: Mapping): Table {
  const since = map.since;
  if (since === undefined) return t;
  const created = readBoth(t, { ...map, outcomeDate: -1 }, 0, []).created;
  if (!created)
    throw new InputError(
      "To leave out older leads, the file needs a column with the date each lead was created. Choose it and try again.",
    );
  const rows = t.rows.filter((_, i) => created[i]! >= since);
  if (!rows.length) throw new InputError("No lead was created on or after that day. Choose an earlier one.");
  return { ...t, rows };
}

/** Values that were neither won, lost nor plainly open, in the outcome and in the column that tells open leads from lost ones. */
function unsureValues(s: Source, main: Selection): string[] {
  const { map } = s,
    lostIn = map.lostColumn ?? -1;
  const lists = [
    lostIn >= 0
      ? map.lostFilled
        ? []
        : unsureIn(s, main.settles, lostIn)
      : !map.filledMeansWon && lostIn !== EVERYONE_ELSE
        ? unsureIn(s, main.settles, map.outcome, () => false)
        : [],
    main.settles ? unsureIn(s, main.settles, main.settles.column) : [],
  ];
  return lists
    .filter((x) => x.length)
    .map(
      (top) =>
        `Counted as neither won nor lost: ${top
          .slice(0, 4)
          .map((x) => `"${x.label}" (${count(x.n)})`)
          .join(
            ", ",
          )}${top.length > 4 ? ` and ${count(top.length - 4)} more` : ""}. If any of these means won or lost, say so and check again.`,
    );
}

/** Says so when nothing in the file tells a lost lead from one that is still open. */
function assumedLost({ table, map }: Source, main: Selection): string {
  const open = "If some of those leads are still open, the answer is not reliable.",
    outcome = `"${table.headers[map.outcome]}"`;
  if (map.lostColumn === EVERYONE_ELSE) return `Every lead that was not won was counted as lost. ${open}`;
  if (main.settles || !saysOnlyNo(map)) return "";
  if (map.filledMeansWon) return `Blank ${outcome} cells were counted as lost. ${open}`;
  const known = new Set([...map.won, ...map.lost].map((v) => v.toLowerCase())),
    cells = columnValues(table, map.outcome)
      .map((v) => v.trim())
      .filter((v) => !isBlank(v));
  return cells.every((v) => known.has(v.toLowerCase()))
    ? `Every "${cells.find((v) => map.lost.includes(v.toLowerCase()))}" in ${outcome} was counted as lost. ${open}`
    : "";
}

/** Without dates, leads too new to judge go unnoticed. */
function missingDates(table: Table, map: Mapping): string {
  if (map.created >= 0 && map.outcomeDate >= 0) return "";
  const bad = unreadDates(table);
  if (!bad && !hasDates(table)) return "";
  const missing = [
    map.created < 0 ? "when leads were created" : "",
    map.outcomeDate < 0 ? "when they were won" : "",
  ]
    .filter(Boolean)
    .join(" or ");
  return bad
    ? `"${bad.column}" looks like a date, but "${bad.example}" could not be read as one. So leads too new to judge were not looked for. Write dates as 2026-01-31 and check again.`
    : `No column was recognised as saying ${missing}. So leads too new to judge were not looked for. If there is one, choose it and check again.`;
}

/** A score that helps overall may still fail for one group. That belongs in the headline. */
function exceptFor(
  v: Verdict,
  segments: Segment[],
  column: string,
): { verdict: Verdict; exceptions: string[] } {
  const failing = beatsCoin(v) ? segments.filter((s) => s.flagged && s.result!.low <= 0.5) : [];
  if (!failing.length) return { verdict: v, exceptions: [] };
  const each = failing.map(
    (s) => `${s.name} (${picks(s.result!.auc)} in 100, likely ${span(s.result!.low, s.result!.high)})`,
  );
  return {
    verdict: {
      ...v,
      title: v.kind === "barely" ? "Only just, and not for every group" : "Yes, but not for every group",
      detail: `${v.detail} It does not clearly beat a coin for this "${column}": ${listed(each)}.`,
    },
    exceptions: failing.map((s) => s.name),
  };
}

/** Over all leads the score is no help, or hardly any. But a rep who calls only the very best ones does gain from it. */
function withTop(v: Verdict, top: Report["top"], r: AucResult | null): Verdict {
  if (!top || !r) return v;
  const pc = (x: number) => `${Math.round(x * 100)}%`,
    detail = `Of the ${count(top.leads)} best-scored leads, ${pc(top.rate)} were won, against ${pc(top.rest)} of the rest. That is too big a gap for luck.`;
  return v.kind === "barely"
    ? { ...v, title: "Only just, except at the very top", detail: `${v.detail} ${detail}` }
    : {
        kind: "top-only",
        title: "Only at the very top",
        detail: `Over all leads it is ${v.kind === "no-better" ? "no better" : "not clearly better"} than a coin. But ${detail[0]!.toLowerCase()}${detail.slice(1)}`,
      };
}

/** A rank where 1 is the best looks backwards to a tool that takes more for better. Only the owner knows which it is. */
function rankVerdict(name: string, r: AucResult): Verdict {
  return {
    kind: "backwards",
    title: "Backwards, unless 1 is your best",
    detail: `Leads with a higher "${name}" win less often. If 1 is the best, the score works: turned around, it picks the winner ${picks(1 - r.auc)} times in 100. If a higher number is better, it is backwards.`,
  };
}

function maybeCalibrate(
  score: Float64Array,
  won: Uint8Array,
  kind: string,
  header: string,
  crowd: number,
): CalibrationBin[] | null {
  let min = Infinity,
    max = -Infinity,
    whole = true;
  for (const s of score) {
    min = Math.min(min, s);
    max = Math.max(max, s);
    if (!Number.isInteger(s)) whole = false;
  }
  const named = /prob|likel|propens|chance|percent|%/i.test(header);
  if (min < 0 || max > 100) return null;
  if (kind === "percent" || (kind === "number" && named && max > LIKE_PERCENT))
    return calibration(
      score.map((s) => s / 100),
      won,
      crowd,
    );
  return kind === "number" && max <= 1 && !whole ? calibration(score, won, crowd) : null;
}
