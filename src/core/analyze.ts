import type {
  AucResult,
  CalibrationBin,
  Cohort,
  Mapping,
  Maturity,
  Report,
  Table,
  Verdict,
} from "./types.js";
import { auc, compareIndependent } from "./auc.js";
import { challenge } from "./challenger.js";
import {
  columnValues,
  detectMapping,
  EVERYONE_ELSE,
  guessOutcome,
  hasDates,
  isLeadScore,
  isNo,
  isOpen,
  isRank,
  isScoreName,
  openColumn,
  readOutcome,
  saysOnlyNo,
  statusWithOpen,
  tellsOutcome,
} from "./columns.js";
import { InputError } from "./csv.js";
import { ID_NAME, readField } from "./fields.js";
import { findLeaks } from "./leaks.js";
import { bands, calibration, capacityCurve } from "./lift.js";
import { holm, quantile } from "./math.js";
import { listed } from "./share.js";
import { DAY, isBlank, readDates, readScores } from "./values.js";
import { MIN_LOSSES, MIN_WINS, picks, verdict } from "./verdict.js";

export interface Options {
  mapping?: Partial<Mapping>;
  seed?: number;
  resamples?: number;
  /** The day the file is read, in milliseconds since 1970. Dates after it have not happened yet. Now, unless given. */
  today?: number;
}

const SMALL = 10;
/** Groups listed whatever their size, and the most that are ever compared. */
const LISTED = 12,
  COMPARED = 50;
/** A score out of 10, 20 or 50 is not a percentage. One that never passes this is not taken for a chance of winning. */
const LIKE_PERCENT = 50;
/** Above this share of leads too new to judge, the whole report leaves them out. A judgement call. */
const MANY_TOO_NEW = 0.1;
/** A handful of leads under an unknown status is not worth a question, only a note. */
const FEW = 0.05;
const NOT_PREDICTORS = /(^|[ _])(owner|rep|assigned|assignee)([ _]|$)/i;
const count = (n: number) => n.toLocaleString("en-US");

/** The leads that go into the answer under one way of reading the file. */
interface Selection {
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
  wins: number;
  losses: number;
  maturity: Maturity | null;
  cutoff: number;
  result: AucResult | null;
  verdict: Verdict;
}
/**
 * How to count leads that were not won. As marked; or with every status that is not plainly open taken for a loss; or without
 * the leads that the status column shows as still open.
 */
type Count = "as marked" | "unsure is lost" | { withoutOpenIn: number };
interface Dates {
  created: Float64Array | null;
  closed: Float64Array | null;
  today: number;
}

function select(
  t: Table,
  map: Mapping,
  values: Float64Array,
  dates: Dates,
  skip: Set<number>,
  count: Count = "as marked",
): Selection {
  const lostIn = map.lostColumn ?? -1,
    statusOf = typeof count === "object" ? count.withoutOpenIn : -1;
  const maybeLost = (v: string) =>
    count === "unsure is lost" && !isBlank(v) && !isOpen(v) && !isNo(v) && guessOutcome([v]).won.length === 0;
  const wonSet = new Set(map.won.map((v) => v.toLowerCase())),
    lostSet = new Set(map.lost.map((v) => v.toLowerCase()));
  let keep: number[] = [],
    outcome: number[] = [];
  const said = columnValues(t, map.outcome),
    won = said.map((v) => (map.filledMeansWon ? !isBlank(v) : wonSet.has(v.trim().toLowerCase())));
  // A column that has its own word for open does not need help from another one.
  const settles =
    saysOnlyNo(map) && !said.some(isOpen) ? openColumn(t, [map.score, map.outcome], (i) => won[i]!) : null;
  let open = 0,
    notYet = 0,
    noScore = 0,
    noScoreWins = 0,
    badScore = 0,
    tooNew = 0;
  t.rows.forEach((row, i) => {
    if (skip.has(i)) return;
    const cell = row[map.outcome] ?? "",
      blank = isBlank(cell);
    let o: number;
    if (lostIn === EVERYONE_ELSE) o = won[i] ? 1 : 0;
    else if (lostIn >= 0) {
      const v = row[lostIn] ?? "";
      o = won[i] ? 1 : lostSet.has(v.trim().toLowerCase()) || maybeLost(v) ? 0 : -1;
    } else if (map.filledMeansWon) o = blank ? 0 : 1;
    else {
      const k = blank ? "" : cell.trim().toLowerCase();
      o = wonSet.has(k) ? 1 : lostSet.has(k) || maybeLost(cell) ? 0 : -1;
    }
    if (o < 0) {
      open++;
      return;
    }
    if (
      o === 0 &&
      settles &&
      !settles.decided.has((row[settles.column] ?? "").trim().toLowerCase()) &&
      !maybeLost(row[settles.column] ?? "")
    ) {
      notYet++;
      return;
    }
    if (o === 0 && statusOf >= 0 && isOpen(row[statusOf] ?? "")) {
      notYet++;
      return;
    }
    if (Number.isNaN(values[i]!)) {
      if (isBlank(row[map.score] ?? "")) {
        noScore++;
        noScoreWins += o;
      } else badScore++;
      return;
    }
    keep.push(i);
    outcome.push(o);
  });
  const age = settling(keep, outcome, dates);
  const everyone = age ? result(keep, outcome, values) : null;
  let maturity: Maturity | null = null,
    cutoff = Infinity;
  if (age) {
    cutoff = age.cutoff;
    const old = keep.map((i, k) => [i, outcome[k]!] as const).filter(([i]) => dates.created![i]! <= cutoff);
    const setAside = age.young > keep.length * MANY_TOO_NEW;
    maturity = {
      medianDays: age.medianDays,
      p90Days: age.p90Days,
      immatureLeads: age.young,
      setAside,
      matured: result(
        old.map((x) => x[0]),
        old.map((x) => x[1]),
        values,
        30,
      ),
      everyone,
    };
    if (setAside) {
      tooNew = keep.length - old.length;
      keep = old.map((x) => x[0]);
      outcome = old.map((x) => x[1]);
    }
  }
  const pick = (d: Float64Array | null) => {
    const x = d && Float64Array.from(keep, (i) => d[i]!);
    return x && x.some((v) => !Number.isNaN(v)) ? x : null;
  };
  const wins = outcome.reduce((a, b) => a + b, 0),
    losses = keep.length - wins,
    r = result(keep, outcome, values);
  return {
    keep,
    score: Float64Array.from(keep, (i) => values[i]!),
    won: Uint8Array.from(outcome),
    created: pick(dates.created),
    closed: pick(dates.closed),
    open,
    notYet,
    settles,
    noScore,
    noScoreWins,
    badScore,
    tooNew,
    wins,
    losses,
    maturity,
    cutoff,
    result: r,
    verdict: verdict(r, wins, losses),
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
function readBoth(t: Table, map: Mapping, today: number, warnings: string[]): Dates {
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
function repeats(t: Table): { copies: Set<number>; again: Set<number>; column: string } {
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

export function analyze(table: Table, options: Options = {}): Report {
  const map: Mapping = { ...detectMapping(table), ...options.mapping };
  // A choice made by a person settles which column it is.
  if (options.mapping?.outcome !== undefined) {
    if (!options.mapping.rivals) map.rivals = [];
    if (options.mapping.weak === undefined) map.weak = false;
    if (options.mapping.lostColumn === undefined) map.lostColumn = -1;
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
  if (!map.filledMeansWon && map.lost.length === 0 && map.lostColumn !== EVERYONE_ELSE)
    throw new InputError(
      `Nothing in "${outcomeName}" is marked as a loss. Choose which values mean lost, or the column where lost leads are marked.`,
    );

  const warnings = [...table.warnings];
  const scoreRaw = columnValues(table, map.score);
  const scores = readScores(scoreRaw, table.delimiter);
  const dates = readBoth(table, map, options.today ?? Date.now(), warnings);
  const { copies, again, column: idName } = repeats(table);
  const main = select(table, map, scores.values, dates, copies);

  /** Values that are neither won, lost nor plainly open, most common first. In another column than the outcome, those of won leads say nothing. */
  const unsureIn = (column: number, skip: (v: string) => boolean = isNo) => {
    const decided = new Set(
        [...map.won, ...map.lost, ...(main.settles?.decided ?? [])].map((v) => v.toLowerCase()),
      ),
      rest = new Map<string, { label: string; n: number }>();
    const wins = new Set(map.won.map((v) => v.toLowerCase())),
      won = (cell: string) => (map.filledMeansWon ? !isBlank(cell) : wins.has(cell.trim().toLowerCase()));
    for (const r of table.rows) {
      if (column !== map.outcome && won(r[map.outcome] ?? "")) continue;
      const v = (r[column] ?? "").trim(),
        k = v.toLowerCase();
      if (isBlank(v) || decided.has(k) || isOpen(k) || skip(v)) continue;
      const e = rest.get(k);
      if (e) e.n++;
      else rest.set(k, { label: v, n: 1 });
    }
    return [...rest.values()].sort((a, b) => b.n - a.n);
  };

  // Other ways to read the same file. If one gives a different answer, there is no honest verdict to give.
  const doubts: { title: string; detail: string }[] = [];
  const consider = (other: Selection, title: string, detail: string, note: string) => {
    if (other.verdict.kind === main.verdict.kind) warnings.push(note);
    else doubts.push({ title, detail });
  };
  const rivals = (
    used: number,
    others: number[] = [],
    read: (column: number) => Selection,
    title: string,
    could: string,
    choose: string,
  ) => {
    const roles = [map.score, map.outcome, map.created, map.outcomeDate],
      names = (c: number[]) => listed([used, ...c].map((i) => `"${table.headers[i]}"`));
    const differ: number[] = [],
      agree: number[] = [];
    for (const c of others) {
      if (roles.includes(c)) continue;
      const { kind } = read(c).verdict;
      if (kind === main.verdict.kind) agree.push(c);
      else if (kind !== "not-enough-data" || used === map.outcome) differ.push(c); // a score few leads have cannot disagree
    }
    const byName =
      used === map.score &&
      isLeadScore(table.headers[used]!) &&
      !others.some((c) => isLeadScore(table.headers[c]!));
    if (differ.length && byName)
      warnings.push(
        `"${table.headers[used]}" was used as the score, going by its name. ${listed(differ.map((i) => `"${table.headers[i]}"`))} would give a different answer. If your team works from ${differ.length === 1 ? "that one" : "one of those"}, choose it and check again.`,
      );
    else if (differ.length)
      doubts.push({
        title,
        detail: `${names(differ)} could each ${could}, and they give different answers. Choose the ${choose} column and check again.`,
      });
    else if (agree.length)
      warnings.push(
        `${names(agree)} could each ${could}. "${table.headers[used]}" was used. ${agree.length === 1 ? "The other leads" : "The others lead"} to the same verdict.`,
      );
  };
  if (map.weak)
    doubts.push({
      title: "Which column says who was won?",
      detail: `"${outcomeName}" looks like the outcome, but it could also be about something else, such as a booked meeting. If it does say which leads became customers, choose it as the outcome and check again.`,
    });
  rivals(
    map.outcome,
    map.rivals,
    (c) => select(table, { ...map, ...readOutcome(table, c) }, scores.values, dates, copies),
    "Which column says who was won?",
    "say who was won",
    "outcome",
  );
  rivals(
    map.score,
    map.scoreRivals,
    (c) =>
      select(
        table,
        { ...map, score: c },
        readScores(columnValues(table, c), table.delimiter).values,
        dates,
        copies,
      ),
    "Which column is your lead score?",
    "be the lead score",
    "score",
  );
  if (!doubts.length && map.lostColumn !== EVERYONE_ELSE) {
    const how =
      "Choose the column where lost leads are marked and the values that mean lost, or count everyone else as lost, and check again.";
    const words = !map.filledMeansWon && !saysOnlyNo(map) && (map.lostColumn ?? -1) < 0;
    const by = main.settles?.column ?? (words ? map.outcome : (map.lostColumn ?? -1)),
      status = main.settles || !saysOnlyNo(map) ? -1 : statusWithOpen(table, [map.score, map.outcome]);
    if (by >= 0 && !(map.sure && !main.settles)) {
      const other = select(table, map, scores.values, dates, copies, "unsure is lost");
      if (other.losses - main.losses > main.losses * FEW && other.verdict.kind !== main.verdict.kind)
        doubts.push({
          title: "Which leads were lost?",
          detail: `"${table.headers[by]}" holds values that could mean lost, such as ${unsureIn(by)
            .slice(0, 3)
            .map((x) => `"${x.label}"`)
            .join(
              ", ",
            )}. Counting them as lost changes the answer. ${words ? "Say which of them mean won, lost or neither, and check again." : how}`,
        });
    } else if (status >= 0) {
      const other = select(table, map, scores.values, dates, copies, { withoutOpenIn: status });
      if (other.notYet > 0 && other.verdict.kind !== main.verdict.kind)
        doubts.push({
          title: "Which leads were lost?",
          detail: `"${outcomeName}" says who was won. For ${count(other.notYet)} of the others, "${table.headers[status]}" says they are still being worked. Counting those as lost, or leaving them out, gives different answers. ${how}`,
        });
    }
  }
  if (scores.other) {
    const i = scores.values.findIndex((v, k) => v !== scores.other![k] && !isBlank(scoreRaw[k]!));
    const example = scoreRaw[i]?.trim() ?? "",
      say = [scores.values[i], scores.other[i]]
        .map((v) => (v === undefined || Number.isNaN(v) ? "nothing readable" : String(v)))
        .join(" or ");
    consider(
      select(table, map, scores.other, dates, copies),
      "The scores can be read two ways",
      `In "${table.headers[map.score]}", "${example}" could mean ${say}, and the answer depends on which. Save the scores as plain numbers such as 1234.5, with no mark for thousands, and check again.`,
      `Numbers in "${table.headers[map.score]}" can be read two ways: "${example}" could mean ${say}. The first was used. The other leads to the same verdict.`,
    );
  }
  if (again.size > 0) {
    const what = `${count(again.size)} ${again.size === 1 ? "row repeats a lead" : "rows repeat leads"} already listed, going by "${idName}"`;
    consider(
      select(table, map, scores.values, dates, new Set([...copies, ...again])),
      "The same leads appear more than once",
      `${what}. Counting each lead once gives a different answer. Keep one row for each lead and check again.`,
      `${what}. Each row was counted, which makes the likely range look narrower than it is. Keep one row for each lead for a fair range.`,
    );
  }

  const { keep, score, won, created, closed, cutoff, maturity, wins, losses } = main;
  const excluded = [
    {
      reason:
        (map.lostColumn ?? -1) >= 0
          ? `neither won, nor marked as lost in "${table.headers[map.lostColumn!]}"`
          : "still open, or an outcome you did not count",
      count: main.open,
    },
    { reason: `still open, going by "${table.headers[main.settles?.column ?? -1]}"`, count: main.notYet },
    { reason: "no score", count: main.noScore },
    { reason: "score could not be read", count: main.badScore },
    { reason: "an exact copy of another row", count: copies.size },
    { reason: "too new to judge, or no created date to tell", count: main.tooNew },
  ].filter((e) => e.count > 0);
  if (main.noScore > table.rows.length * 0.1)
    warnings.push(
      `${count(main.noScore)} finished leads had no score, and ${count(main.noScoreWins)} of them were won. They are not in the result, so it describes scored leads only.`,
    );
  if (map.lostColumn === EVERYONE_ELSE)
    warnings.push(
      `Every lead that was not won was counted as lost. If some are still open, the answer is not reliable.`,
    );
  else if (map.filledMeansWon && !main.settles && (map.lostColumn ?? -1) < 0)
    warnings.push(
      `Blank "${outcomeName}" cells were counted as lost. If some of those leads are still open, the answer is not reliable.`,
    );
  const known = new Set([...map.won, ...map.lost].map((v) => v.toLowerCase()));
  if (!map.filledMeansWon && map.lostColumn !== EVERYONE_ELSE) {
    const cells = columnValues(table, map.outcome)
      .map((v) => v.trim())
      .filter((v) => !isBlank(v));
    if (saysOnlyNo(map) && !main.settles && cells.every((v) => known.has(v.toLowerCase())))
      warnings.push(
        `Every "${cells.find((v) => map.lost.includes(v.toLowerCase()))}" in "${outcomeName}" was counted as lost. If some of those leads are still open, the answer is not reliable.`,
      );
  }
  // Values that were neither won, lost nor plainly open, in the outcome and in the column that tells open leads from lost ones.
  const unsure = (column: number, skip?: (v: string) => boolean) => {
    const top = unsureIn(column, skip);
    if (top.length)
      warnings.push(
        `Counted as neither won nor lost: ${top
          .slice(0, 4)
          .map((x) => `"${x.label}" (${count(x.n)})`)
          .join(
            ", ",
          )}${top.length > 4 ? ` and ${count(top.length - 4)} more` : ""}. If any of these means won or lost, say so and check again.`,
      );
  };
  if ((map.lostColumn ?? -1) >= 0) unsure(map.lostColumn!);
  else if (!map.filledMeansWon && map.lostColumn !== EVERYONE_ELSE) unsure(map.outcome, () => false);
  if (main.settles) unsure(main.settles.column);
  if (
    isRank(table.headers[map.score]!) &&
    main.result &&
    main.verdict.kind !== "backwards" &&
    main.verdict.kind !== "too-bad"
  )
    warnings.push(
      `A higher "${table.headers[map.score]}" was read as better. If 1 is your best, the score is backwards.`,
    );

  if ((map.created < 0 || map.outcomeDate < 0) && hasDates(table)) {
    const missing = [
      map.created < 0 ? "when leads were created" : "",
      map.outcomeDate < 0 ? "when they were won" : "",
    ]
      .filter(Boolean)
      .join(" or ");
    warnings.push(
      `No column was recognised as saying ${missing}. So leads too new to judge were not looked for. If there is one, choose it and check again.`,
    );
  }

  const n = keep.length,
    distinctScores = new Set(score).size;
  const name = (i: number) => table.headers[i] ?? null,
    columns = {
      score: name(map.score),
      outcome: name(map.outcome),
      lost: name(map.lostColumn ?? -1),
      created: name(map.created),
      closed: name(map.outcomeDate),
    };
  if (distinctScores === 1) warnings.push("Every lead has the same score, so it cannot rank anything.");
  const base = {
    version: 1 as const,
    rowsRead: table.rows.length,
    leads: n,
    wins,
    losses,
    excluded,
    columns,
    scoreKind: scores.kind,
    distinctScores,
    warnings,
  };
  if (doubts.length) {
    return {
      ...base,
      result: null,
      verdict: { kind: "unclear", title: doubts[0]!.title, detail: doubts.map((d) => d.detail).join(" ") },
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
    n > 0
      ? bands(score, won, (s) =>
          scores.kind === "number" ? `Score ${labels.get(s)}` : (labels.get(s) ?? String(s)),
        )
      : { bands: [], are: "values" as const };

  const used = new Set([map.score, map.outcome, map.lostColumn ?? -1, map.created, map.outcomeDate]);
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
    verdict:
      main.verdict.kind === "backwards" && isRank(table.headers[map.score]!)
        ? rankVerdict(table.headers[map.score]!, main.result!)
        : main.verdict,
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

function weeksIn(created: Float64Array | null): number | null {
  if (!created) return null;
  let a = Infinity,
    b = -Infinity;
  for (const t of created)
    if (!Number.isNaN(t)) {
      a = Math.min(a, t);
      b = Math.max(b, t);
    }
  const weeks = (b - a) / DAY / 7;
  return weeks >= 2 ? weeks : null;
}

const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function subset(
  score: Float64Array,
  won: Uint8Array,
  rows: number[],
  min = SMALL,
): { wins: number; result: AucResult | null } {
  const w = Uint8Array.from(rows, (r) => won[r]!);
  const wins = w.reduce((a, b) => a + b, 0);
  return {
    wins,
    result:
      wins >= min && rows.length - wins >= min
        ? auc(
            Float64Array.from(rows, (r) => score[r]!),
            w,
          )
        : null,
  };
}

function overTime(
  score: Float64Array,
  won: Uint8Array,
  created: Float64Array | null,
  cutoff: number,
): { cohorts: Cohort[]; trend: Report["cohortTrend"] } {
  if (!created) return { cohorts: [], trend: null };
  const rows = Array.from({ length: score.length }, (_, i) => i)
    .filter((i) => !Number.isNaN(created[i]!))
    .sort((a, b) => created[a]! - created[b]!);
  if (rows.length < 20) return { cohorts: [], trend: null };

  const first = new Date(created[rows[0]!]!),
    final = new Date(created[rows[rows.length - 1]!]!);
  const months =
    (final.getUTCFullYear() - first.getUTCFullYear()) * 12 + final.getUTCMonth() - first.getUTCMonth() + 1;
  const step = months <= 14 ? 1 : months <= 42 ? 3 : 12;
  const groups = new Map<number, number[]>();
  for (const i of rows) {
    const d = new Date(created[i]!);
    const k = Math.floor((d.getUTCFullYear() * 12 + d.getUTCMonth()) / step);
    const g = groups.get(k);
    if (g) g.push(i);
    else groups.set(k, [i]);
  }
  const cohorts =
    groups.size < 2
      ? []
      : [...groups].map(([k, g]): Cohort => {
          const y = Math.floor((k * step) / 12),
            m = (k * step) % 12;
          const label = step === 1 ? `${MONTH[m]} ${y}` : step === 3 ? `Q${m / 3 + 1} ${y}` : String(y);
          return {
            label,
            leads: g.length,
            ...subset(score, won, g),
            immature: Date.UTC(y, m + step, 1) > cutoff,
          };
        });

  const settled = rows.filter((i) => created[i]! <= cutoff);
  const half = Math.floor(settled.length / 2);
  const early = subset(score, won, settled.slice(0, half), 20).result,
    late = subset(score, won, settled.slice(half), 20).result;
  return { cohorts, trend: early && late ? { early, late, pValue: compareIndependent(early, late) } : null };
}

function bySegment(
  score: Float64Array,
  won: Uint8Array,
  raw: string[],
): Pick<Report, "segments" | "segmentsLeftOut"> {
  const groups = new Map<string, { name: string; rows: number[] }>();
  raw.forEach((v, i) => {
    const name = isBlank(v) ? "Blank" : v.trim(),
      k = name.toLowerCase();
    const g = groups.get(k);
    if (g) g.rows.push(i);
    else groups.set(k, { name, rows: [i] });
  });
  if (groups.size < 2) return { segments: [], segmentsLeftOut: 0 };
  const top = [...groups.values()]
    .sort((a, b) => b.rows.length - a.rows.length)
    .slice(0, COMPARED)
    .map((g) => ({ g, own: subset(score, won, g.rows) }))
    .filter((x, i) => i < LISTED || x.own.result);
  const tested = top.map(({ g, own }) => {
    const inside = new Set(g.rows),
      rest: number[] = [];
    for (let i = 0; i < score.length; i++) if (!inside.has(i)) rest.push(i);
    const other = subset(score, won, rest).result;
    return { g, own, p: own.result && other ? compareIndependent(own.result, other) : null };
  });
  const have = tested.filter((t) => t.p !== null),
    p = have.map((t) => t.p!);
  // Two groups are compared with each other, so both rows are one test and need no adjusting.
  const adjusted = new Map((groups.size === 2 ? p : holm(p)).map((p, i) => [have[i]!, p]));
  const segments = tested.map((t) => {
    const p = adjusted.get(t) ?? null;
    return {
      name: t.g.name,
      leads: t.g.rows.length,
      wins: t.own.wins,
      result: t.own.result,
      adjustedP: p,
      flagged: p !== null && p < 0.05,
    };
  });
  return { segments, segmentsLeftOut: groups.size - segments.length };
}
