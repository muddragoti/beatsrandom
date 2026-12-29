import type { AucResult, CalibrationBin, Mapping, Report, Segment, Table, Verdict } from "./types.js";
import { challenge } from "./challenger.js";
import {
  columnValues,
  detectMapping,
  EVERYONE_ELSE,
  hasDates,
  isRank,
  isScoreName,
  saysOnlyNo,
  tellsOutcome,
  unreadDates,
} from "./columns.js";
import { InputError } from "./csv.js";
import { findDoubts, unsureIn } from "./doubts.js";
import { readField } from "./fields.js";
import { bySegment, overTime, weeksIn } from "./groups.js";
import { findLeaks } from "./leaks.js";
import { bands, calibration, capacityCurve } from "./lift.js";
import { moneyInTopFifth } from "./money.js";
import { readBoth, repeats, select, type Selection, type Source } from "./select.js";
import { listed } from "./share.js";
import { isBlank, readScores } from "./values.js";
import { beatsCoin, MIN_LOSSES, MIN_WINS, picks, span } from "./verdict.js";

export interface Options {
  mapping?: Partial<Mapping>;
  seed?: number;
  resamples?: number;
  /** The day the file is read, in milliseconds since 1970. Dates after it have not happened yet. Now, unless given. */
  today?: number;
}

/** A score out of 10, 20 or 50 is not a percentage. One that never passes this is not taken for a chance of winning. */
const LIKE_PERCENT = 50;
const NOT_PREDICTORS = /(^|[ _])(owner|rep|assigned|assignee)([ _]|$)/i;
const count = (n: number) => n.toLocaleString("en-US");

export function analyze(table: Table, options: Options = {}): Report {
  const map: Mapping = { ...detectMapping(table), ...options.mapping };
  // A choice made by a person settles which column it is.
  if (options.mapping?.outcome !== undefined) {
    if (!options.mapping.rivals) map.rivals = [];
    if (options.mapping.weak === undefined) map.weak = false;
    if (options.mapping.lostColumn === undefined) map.lostColumn = -1;
    if (options.mapping.lostFilled === undefined) map.lostFilled = false;
  }
  if (options.mapping?.score !== undefined && !options.mapping.scoreRivals) map.scoreRivals = [];
  const list = table.headers.join(", ");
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
    throw new InputError(`Nothing in "${outcomeName}" is marked as a win. Choose which values mean won.`);
  if (!map.filledMeansWon && map.lost.length === 0 && !map.lostFilled && map.lostColumn !== EVERYONE_ELSE)
    throw new InputError(
      `Nothing in "${outcomeName}" is marked as a loss. Choose which values mean lost, or the column where lost leads are marked.`,
    );

  const warnings = [...table.warnings];
  const scoreRaw = columnValues(table, map.score);
  const scores = readScores(scoreRaw, table.delimiter);
  const { copies, again, column: idName } = repeats(table);
  const source: Source = {
    table,
    map,
    values: scores.values,
    dates: readBoth(table, map, options.today ?? Date.now(), warnings),
    skip: copies,
  };
  const main = select(source);
  const doubts = findDoubts(source, main, scores, { rows: again, column: idName });
  warnings.push(...doubts.notes);

  const { keep, score, won, created, closed, cutoff, maturity, wins, losses } = main,
    name = (i: number) => table.headers[i] ?? null,
    lostIn = map.lostColumn ?? -1;
  const excluded = [
    {
      reason:
        lostIn >= 0
          ? `neither won, nor marked as lost in "${name(lostIn)}"`
          : "still open, or an outcome you did not count",
      count: main.open,
    },
    { reason: `still open, going by "${name(main.settles?.column ?? -1)}"`, count: main.notYet },
    { reason: "marked as a bad fit, so never a real prospect", count: main.badFit },
    { reason: "no score", count: main.noScore },
    { reason: "score could not be read", count: main.badScore },
    { reason: "an exact copy of another row", count: copies.size },
    { reason: "too new to judge, or no created date to tell", count: main.tooNew },
  ].filter((e) => e.count > 0);
  if (main.noScore > table.rows.length * 0.1)
    warnings.push(
      `${count(main.noScore)} finished leads had no score, and ${count(main.noScoreWins)} of them were won. They are not in the result, so it describes scored leads only.`,
    );
  warnings.push(...unsureValues(source, main));
  const distinctScores = new Set(score).size,
    rank = scores.kind === "number" && isRank(name(map.score)!, distinctScores);
  if (rank && main.result && main.verdict.kind !== "backwards" && main.verdict.kind !== "too-bad")
    warnings.push(
      `A higher "${name(map.score)}" was read as better. If 1 is your best, the score is backwards.`,
    );
  const missing = missingDates(table, map);
  if (missing) warnings.push(missing);
  if (distinctScores === 1) warnings.push("Every lead has the same score, so it cannot rank anything.");

  const base = {
    version: 1 as const,
    rowsRead: table.rows.length,
    leads: keep.length,
    wins,
    losses,
    counted: main.counted,
    caveats: [assumedLost(source, main), main.badFitNote].filter(Boolean),
    excluded,
    columns: {
      score: name(map.score),
      outcome: name(map.outcome),
      lost: name(lostIn),
      created: name(map.created),
      closed: name(map.outcomeDate),
      segment: name(map.segment),
    },
    scoreKind: scores.kind,
    distinctScores,
    warnings,
  };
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
      exceptions: [],
      money: null,
      bands: [],
      bandsAre: "values",
      capacity: [],
      calibration: null,
      cohorts: [],
      cohortTrend: null,
      maturity: null,
      weeks: null,
      segments: [],
      segmentsLeftOut: 0,
      leaks: [],
      challenger: null,
      challengerSkipped: null,
    };
  }

  const enough = wins >= MIN_WINS && losses >= MIN_LOSSES;
  const labels = new Map<number, string>();
  keep.forEach((i) => {
    const s = scores.values[i]!;
    if (!labels.has(s)) labels.set(s, scoreRaw[i]!.trim());
  });
  const band =
    keep.length > 0
      ? bands(score, won, (s) =>
          scores.kind === "number" ? `Score ${labels.get(s)}` : (labels.get(s) ?? String(s)),
        )
      : { bands: [], are: "values" as const };

  const used = new Set([map.score, map.outcome, lostIn, map.created, map.outcomeDate]);
  const fields = enough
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
  const leaks = enough
    ? findLeaks(fields, won, closed, new Set(table.headers.filter((_, i) => tellsOutcome(table, i))))
    : [];
  const leaky = new Set(leaks.map((l) => l.column));
  const usable = fields.filter(
    (f) =>
      (f.kind === "number" || f.kind === "category") &&
      !leaky.has(f.name) &&
      !NOT_PREDICTORS.test(f.name) &&
      !isScoreName(f.name) &&
      f.name !== table.headers[main.settles?.column ?? -1],
  );
  const challenger = enough
    ? challenge(usable, score, won, created, cutoff, options.seed)
    : "There are not enough results yet.";
  const groups =
    map.segment >= 0 && enough
      ? bySegment(
          score,
          won,
          keep.map((i) => table.rows[i]![map.segment] ?? ""),
        )
      : { segments: [], segmentsLeftOut: 0 };
  const { cohorts, trend } = overTime(score, won, created, maturity?.setAside ? Infinity : cutoff);

  return {
    ...base,
    result: main.result,
    ...exceptFor(
      main.verdict.kind === "backwards" && rank ? rankVerdict(name(map.score)!, main.result!) : main.verdict,
      groups.segments,
      name(map.segment) ?? "",
    ),
    money: enough ? moneyInTopFifth(table, keep, score, won, options.seed) : null,
    bands: band.bands,
    bandsAre: band.are,
    capacity: main.result ? capacityCurve(score, won, options.seed, options.resamples) : [],
    calibration: enough ? maybeCalibrate(score, won, scores.kind, table.headers[map.score]!) : null,
    cohorts,
    cohortTrend: trend,
    maturity,
    weeks: weeksIn(created),
    ...groups,
    leaks,
    challenger: typeof challenger === "string" ? null : challenger,
    challengerSkipped: typeof challenger === "string" ? challenger : null,
  };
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
    );
  return kind === "number" && max <= 1 && !whole ? calibration(score, won) : null;
}
