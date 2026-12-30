import type { AucResult, Mapping, Maturity, Table, Verdict } from "./types.js";
import { auc, aucWithin, midranks, withinIfGood } from "./auc.js";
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
import { EFFORT, listed } from "./share.js";
import { DAY, isBlank, noScore, readDates } from "./values.js";
import { beatsCoin, firmsIn, MIN_LOSSES, MIN_WINS, picks, side, span, verdict } from "./verdict.js";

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
  /** Counted over this many first days of every lead, so that it does not go on growing for the ones that go well. Null for a total. */
  firstDays: number | null;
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
  /** Leave out leads with one of these scores. */
  notScores?: ReadonlySet<number>;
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
  /** Leads left out because of a score that many lost and few won leads have. */ floor: number;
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
  /** Each group holds too little of the score's range to compare one with the rest, as when groups are the score cut into bands. */
  banded?: boolean;
  /** The scores over all leads, where `score` holds places among leads of one group or with as many calls. */
  own?: Float64Array;
  /** What has to be said beside the verdict about how leads were compared. */
  notes: string[];
}

const ANY = "any value";

const judge = (r: AucResult | null, x: { wins: number; losses: number; company: Int32Array | null }) =>
  verdict(r, x.wins, x.losses, x.company && firmsIn(x.company));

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
      floor: 0,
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
    else if (way.notScores?.has(values[i]!)) left.floor++;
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
export function placeWithin(score: Float64Array, group: number[]): Float64Array {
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

export const monthsOf = (created: Float64Array): number[] =>
  Array.from(created, (t) => {
    const d = new Date(t);
    return Number.isNaN(t) ? -1 : d.getUTCFullYear() * 12 + d.getUTCMonth();
  });

/**
 * Compares each lead with others created in the same month when that changes the answer or the figure. A rep chooses between leads that are
 * there at the same time. Each score is then replaced by its place among the scores of its month.
 */
function byMonth(x: Selection): Selection {
  if (!x.created || !x.result) return x;
  const month = monthsOf(x.created),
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
        detail: `Among leads that somebody called, it is ${than(called.verdict)} a coin. It only looks better, with ${picks(all.result.auc)} in 100, when leads that nobody called count as lost.`,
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
  return insideGroups(s, aboveFloor(s, way, beforeFloor(s, way)));
}
/** The same, before leads are left out for a score that may have been cleared. */
export const beforeFloor = (s: Source, way: Way = {}): Selection => sameWork(s, way);

/** One score has to hold this share of the lost leads before it is looked at, and at most half as large a share of the won ones. */
const PILE = 0.1,
  FEWER_WON = 0.5,
  /** On a scale of five or fewer, the lowest value holds many of the won leads too. */
  SHORT_SCALE = 5,
  FEWER_ON_SHORT = 2 / 3,
  /** A score that is not the lowest also has to be this many times as common as a usual one. */
  CROWDED = 5,
  /** With no more different scores than this, the lowest one carries much of what a good score knows. */
  FEW_SCORES = 10;

export interface Pile {
  value: number;
  lost: number;
  won: number;
}

/**
 * The scores that far more lost leads have than one would expect. Beside the first there can be others, as when each reason for a
 * loss sets a score of its own. The next one always has to be crowded. The new lowest one would do on any short scale.
 */
export function pilesOf(own: number[], won: ArrayLike<number>): Pile[] {
  const out: Pile[] = [];
  let left = own.map((value, k) => ({ value, won: won[k]! }));
  for (;;) {
    const pile = pileOf(left, out.length > 0);
    if (!pile) return out;
    out.push(pile);
    left = left.filter((x) => x.value !== pile.value);
  }
}

function pileOf(leads: { value: number; won: number }[], crowdedOnly: boolean): Pile | null {
  const at = new Map<number, { value: number; lost: number; won: number }>();
  for (const { value, won } of leads) {
    const e = at.get(value) ?? { value, lost: 0, won: 0 };
    if (won) e.won++;
    else e.lost++;
    at.set(value, e);
  }
  // Without it, two scores have to be left to compare.
  if (at.size < 3) return null;
  const all = [...at.values()].sort((a, b) => a.lost + a.won - b.lost - b.won),
    usual = all[Math.floor(all.length / 2)]!,
    floor = all.reduce((a, e) => Math.min(a, e.value), Infinity),
    wins = all.reduce((a, e) => a + e.won, 0),
    losses = leads.length - wins,
    fewer = at.size <= SHORT_SCALE ? FEWER_ON_SHORT : FEWER_WON;
  return (
    all
      .filter(
        (e) =>
          e.lost >= PILE * losses &&
          e.won / wins <= (fewer * e.lost) / losses &&
          ((!crowdedOnly && e.value === floor) || e.lost + e.won >= CROWDED * (usual.lost + usual.won)),
      )
      .sort((a, b) => b.lost - a.lost)[0] ?? null
  );
}

/**
 * Some systems set a score to zero once a lead is lost. Then that one score gives the loss away, and any score looks good.
 *
 * On a short scale the lowest score is crowded with lost leads under a good score too, and without it a good score loses much of its
 * edge. There a doubt is only a remark, unless the other leads show that less than half of the edge is left.
 * So the answer has to hold among the leads that score something else.
 */
function aboveFloor(s: Source, way: Way, x: Selection): Selection {
  if (!beatsCoin(x.verdict) || x.verdict.kind === "called-not-buyers") return x;
  const own = x.keep.map((i) => s.values[i]!),
    piles = pilesOf(own, x.won);
  if (!piles.length) return x;
  const values = new Set(piles.map((p) => p.value)),
    lost = piles.reduce((a, p) => a + p.lost, 0),
    won = piles.reduce((a, p) => a + p.won, 0),
    lowest = piles.length === 1 && !own.some((v) => v < piles[0]!.value),
    scores = new Set(own).size;
  const real = byMonth(
    pick(s, {
      ...way,
      onlyCalled: way.onlyCalled || x.uncalled > 0,
      notBadFits: x.badFit > 0,
      notScores: values,
    }),
  );
  if (real.losses < MIN_LOSSES || real.wins < MIN_WINS || !real.result) return x;
  const cells = columnValues(s.table, s.map.score),
    label = [...values]
      .sort((a, b) => a - b)
      .map((v) => cells[x.keep[own.indexOf(v)]!]!.trim())
      .join(" or "),
    many = `${lost.toLocaleString("en-US")} lost leads and ${won || "no"} won ${won === 1 ? "one" : "ones"} score ${label}${lowest ? ", the lowest score there is" : ", far more than any other score"}.`,
    all = picks(x.result!.auc),
    // With fewer leads the range is wider. That alone is no reason to take an answer back.
    thinner = real.verdict.kind === "cannot-tell" && real.result.auc - 0.5 > (x.result!.auc - 0.5) / 2;
  if (thinner || holds(real, x))
    return Math.abs(picks(real.result.auc) - all) < SAME
      ? x
      : {
          ...x,
          notes: [
            ...x.notes,
            `${many} If scores are cleared when a lead is lost, those say nothing. Without them the score picks the winner ${picks(real.result.auc)} times in 100 (likely range ${span(real.result.low, real.result.high)}).`,
          ],
        };
  const left = scores - values.size,
    half = 0.5 + (x.result!.auc - 0.5) / 2;
  if (left < 3 || (scores <= FEW_SCORES && real.result.high >= half))
    return {
      ...x,
      notes: [
        ...x.notes,
        `${many} Among all other leads it is ${than(real.verdict)} a coin. With so few different scores that can be a good score at work. But if your system sets the score to ${label} once a lead is lost, that is no skill at all.`,
      ],
    };
  return {
    ...real,
    verdict: {
      kind: "fit-not-buyers",
      title: `It only knows who scores ${label}`,
      detail: `${many} Among all other leads it is ${than(real.verdict)} a coin. It only looks better, with ${all} in 100, when those count. If your system sets the score to ${label} once a lead is lost, that is no skill at all. If they scored ${label} on the day they arrived, the score can sort those out and nothing more.`,
    },
  };
}

type Answer = Pick<Selection, "result" | "verdict">;
/** A smaller loss than this does not take a "yes" back, even where it crosses the line to "only just". */
const REAL_LOSS = 0.03;

/** True when a good answer survives a closer look. One that shrinks to "only just" by a real amount does not. */
function holds(closer: Answer, first: Answer): boolean {
  if (!beatsCoin(closer.verdict)) return false;
  if (closer.verdict.kind !== "barely" || first.verdict.kind === "barely") return true;
  const loss = first.result!.auc - closer.result!.auc;
  return loss < REAL_LOSS && loss < (first.result!.auc - 0.5) / 2;
}

/** How a verdict that is no clear "yes" compares with a coin, in words. */
const than = (v: Verdict): string =>
  v.kind === "barely"
    ? "hardly better than"
    : side(v) === "worse"
      ? "worse than"
      : v.kind === "cannot-tell"
        ? "not clearly better than"
        : "no better than";

/** Groups that are usually worked out from the score. Inside one of those little of any score is left. */
const FROM_SCORE =
  /(^|[^a-z])(score|grade|rating|tier|band|level|class|priority|bucket|decile|fit|temperature)([^a-z]|$)/i;

/**
 * What brought a lead in. It is known on the first day, scores count it, and a rep chooses between leads of different kinds.
 * A "Channel Manager" or a "Source Region" is something else.
 */
const ORIGIN = /(^| )(source|channel|campaign|medium)( |$)/,
  NOT_ORIGIN =
    /(^| )(manager|owner|rep|representative|director|team|partner|office|region|country|state|city|territory|market|language|industry|segment|tier|size|status|stage|cost|budget|spend)( |$)/;
export function isOrigin(header: string): boolean {
  const n = header
    .replace(/([a-z])([A-Z])|([A-Z])(?=[A-Z][a-z])/g, "$1$3 $2")
    .replace(/[^a-zA-Z]+/g, " ")
    .toLowerCase();
  return ORIGIN.test(n) && !NOT_ORIGIN.test(n);
}

/** With this share of leads in the group that their score predicts, groups may have been made from the score. A judgement call. */
const BANDS = 0.85;

/** True when groups are hardly more than the score cut into bands, such as a team for each range of scores, with a few exceptions. */
function areBands(score: Float64Array, group: number[]): boolean {
  const place = midranks(score),
    rows = new Map<number, { n: number; sum: number }>();
  group.forEach((g, i) => {
    const e = rows.get(g) ?? { n: 0, sum: 0 };
    e.n++;
    e.sum += place[i]!;
    rows.set(g, e);
  });
  // From the worst-scored group to the best one, each gets as long a stretch of the leads in score order as it has leads.
  const stretch = new Map<number, [number, number]>();
  let start = 0;
  for (const [g, { n }] of [...rows].sort(([, a], [, b]) => a.sum / a.n - b.sum / b.n)) {
    stretch.set(g, [start, start + n]);
    start += n;
  }
  const fits = group.filter((g, i) => {
    const [from, to] = stretch.get(g)!;
    return place[i]! > from && place[i]! <= to + 0.5;
  }).length;
  return fits >= BANDS * group.length;
}

/** The group of each of these leads, from the column used for groups. Null when there is none that could explain a score. */
export function groupsOf(s: Source, keep: number[]): number[] | null {
  const c = s.map.segment;
  if (c < 0 || FROM_SCORE.test(s.table.headers[c]!)) return null;
  const cells = columnValues(s.table, c),
    ids = new Map<string, number>(),
    group = keep.map((i) => {
      const k = isBlank(cells[i]!) ? "" : cells[i]!.trim().toLowerCase();
      if (!ids.has(k)) ids.set(k, ids.size);
      return ids.get(k)!;
    });
  return ids.size < 2 || ids.size > keep.length / 10 ? null : group;
}

/**
 * One team or region can both score higher and win more. Then a score looks good over all leads although it is no help to anybody who
 * calls the leads of one of them. So the answer has to hold among leads of the same group.
 *
 * Where each group is a range of scores it cannot hold, whatever the score is worth. Then the question is which came first. A team
 * that gets the best leads was made from the score, a region was not. The file does not say, so the report asks. It also asks where
 * the groups hold so little of the score's range that a good score could show no more than this one did.
 *
 * Where a lead came from is no such group. A score that puts demo requests above a cold list helps whoever chooses between them.
 */
function insideGroups(s: Source, x: Selection): Selection {
  const c = s.map.segment;
  if (!x.result || !beatsCoin(x.verdict)) return x;
  const group = groupsOf(s, x.keep);
  if (!group) return x;
  const own = aucWithin(x.score, x.won, group, x.company);
  if (!own || own.pValue >= SURE) return x;
  const name = `"${s.table.headers[c]}"`,
    v = judge(own.result, x),
    n = picks(own.result.auc),
    range = span(own.result.low, own.result.high);
  const banded = areBands(x.score, group),
    works = holds({ result: own.result, verdict: v }, x);
  // It has to be of some use, or at least do no harm, to somebody with leads of one kind only.
  if (!works && side(v) !== "worse" && isOrigin(s.table.headers[c]!))
    return {
      ...x,
      banded: true,
      notes: [
        ...x.notes,
        `Most of this comes from ${name}. Among leads with the same one, the score picks the winner ${n} times in 100 (likely range ${range}), which is ${than(v)} a coin. So it helps to choose between leads of different kinds, and hardly between two of the same kind.`,
      ],
    };
  if (banded && !works && side(v) !== "worse")
    return {
      ...x,
      banded,
      verdict: {
        kind: "groups-or-score",
        title: "The score, or the groups?",
        detail: `${name} follows the score almost exactly. Over all leads the score picks the winner ${picks(x.result.auc)} times in 100. Among leads of the same group it is ${than(v)} a coin. Two things can cause that. Either ${name} is decided by the score, as when the best leads go to the senior team. Then the score works, and each group holds too narrow a range of it to show that. Or the groups were there first, as countries are. Then the score only tells them apart, and is no help inside any of them. The file does not say which.`,
        ask: `If ${name} is decided by the score, check again without it as the column for groups. If the groups were there first, do not use the score to order the leads of one group.`,
      },
    };
  if (!works && own.result.high >= withinIfGood(x.score, x.won, group))
    return {
      ...x,
      banded: true,
      verdict: {
        kind: "groups-or-score",
        title: "The score, or the groups?",
        detail: `Some ${name} groups score higher and win more. Over all leads the score picks the winner ${picks(x.result.auc)} times in 100. Among leads of the same group it is ${than(v)} a coin. That does not settle it, because each group holds only a part of all scores, and there even a good score has little to show. Either the score works, or ${name} explains both the scores and the wins. The file does not say which.`,
        ask: `If ${name} is one of the things your score counts, or is decided by the score, check again without it as the column for groups. If not, do not use the score to order the leads of one group.`,
      },
    };
  if (works)
    return Math.abs(n - picks(x.result.auc)) < SAME
      ? { ...x, banded }
      : {
          ...x,
          banded,
          notes: [
            ...x.notes,
            `Some ${name} groups score higher and win more, which helps the score. Among leads of the same group it picks the winner ${n} times in 100 (likely range ${range}).`,
          ],
        };
  return {
    ...x,
    score: placeWithin(x.score, group),
    own: x.score,
    result: own.result,
    verdict: {
      kind: "groups-not-leads",
      title: "It tells groups apart, not leads",
      detail: `Some ${name} groups score higher and win more, so over all leads the score looks good, with ${picks(x.result.auc)} in 100. Among leads of the same group it is ${than(v)} a coin.`,
    },
  };
}
function sameWork(s: Source, way: Way): Selection {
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
/** With more different numbers of calls than this, leads are compared within tenths. */
const EACH_NUMBER = 8;

/**
 * Leads that are called more often win more often. If reps call high scores more, any score looks good. Won leads get more calls
 * because they go on, so only the lost ones can show whether effort followed the score. If it did, the answer has to hold among
 * leads that were called about as often.
 *
 * Where it does not, the kind of count decides. Calls of the first week settle it if deals take longer than that. A total does not: reps who follow a good score,
 * and go on calling the leads that go well, leave the same traces as a useless score that everybody followed. Then the question
 * stays open, and the report says so. The same goes for a plan that gives each score its own number of calls.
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
    known = calls.filter((c) => !Number.isNaN(c)).length,
    place = midranks(calls.map((c) => (Number.isNaN(c) ? Infinity : c))),
    // Nobody knows how often a lead with a blank was called, so it is compared with none.
    band = calls.map((c, i) =>
      Number.isNaN(c) ? -1 - i : few ? c : Math.min(9, Math.floor(((place[i]! - 0.5) / known) * 10)),
    ),
    own = aucWithin(x.score, x.won, band, x.company);
  if (!own) return said;
  const v = judge(own.result, x),
    average = (a: number[]) => (a.reduce((p, q) => p + q, 0) / a.length).toFixed(1),
    name = `"${s.table.headers[s.tries!.column]}"`,
    gap = `Among lost leads, the best-scored third averages ${average(high)} in ${name}, and the worst-scored third ${average(low)}.`;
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
  const doubt =
    whyOpen(s.tries!, name, x) ??
    // Where calls were planned by the score, leads with as many calls have nearly the same score.
    (own.result.high >= withinIfGood(x.score, x.won, band)
      ? {
          why: `${name} follows the score so closely that leads worked about as much hardly differ in score. There even a good score has little to show, so this file cannot tell which.`,
          ask: `To settle this, ${TRIAL}`,
        }
      : null);
  if (doubt)
    return {
      ...said,
      verdict: {
        kind: "calls-or-score",
        title: "The score, or the extra calls?",
        ask: doubt.ask,
        detail: `${gap} Over all leads the score picks the winner ${picks(said.result!.auc)} times in 100. Among leads worked about as much, it is ${than(v)} a coin. Two things can cause that. Either extra calls won those deals, which makes any score look good. Or the score is good, and won leads got more calls because they were going well. ${doubt.why}`,
      },
    };
  return {
    ...x,
    score: placeWithin(x.score, band),
    own: x.score,
    result: own.result,
    verdict: {
      kind: "called-not-buyers",
      title: EFFORT,
      detail: `${gap} Among leads worked about as much, the score is ${than(v)} a coin. It only looks better, with ${picks(said.result!.auc)} in 100, because high scores were called more.`,
    },
  };
}

/** What settles the question for any score, as long as somebody has the patience. */
const TRIAL =
  "have reps work some leads in random order for a few weeks, all to the same plan, then check those.";
/** With more of the won deals than this closed while calls were still being counted, those calls are a result too. */
const QUICK = 0.1;

/**
 * Why a count of calls cannot say whether they came before the success or because of it. Null when it can: calls of the first days do,
 * as long as hardly any deal was won within those days.
 */
function whyOpen(t: Tries, name: string, x: Selection): { why: string; ask: string } | null {
  if (t.firstDays === null)
    return {
      why: 'A total cannot tell which. The number of calls in each lead\'s first week would, in a column such as "Calls in first week".',
      ask: `Add the number of calls each lead got in its first week, and check again. Without that figure, ${TRIAL}`,
    };
  const days = x.keep
      .map((_, i) => i)
      .filter((i) => x.won[i])
      .map((i) => ((x.closed?.[i] ?? NaN) - (x.created?.[i] ?? NaN)) / DAY)
      .filter((d) => !Number.isNaN(d)),
    quick = days.filter((d) => d <= t.firstDays!).length;
  if (days.length < x.wins / 2)
    return {
      why: `${name} settles that if deals take longer than the days it counts. This file does not say how long they take.`,
      ask: `Add the date each lead was created and the date it was won, and check again. Without those, ${TRIAL}`,
    };
  return quick <= QUICK * days.length
    ? null
    : {
        why: `${name} cannot tell which, because ${quick.toLocaleString("en-US")} of ${days.length.toLocaleString("en-US")} deals were won within the days it counts.`,
        ask: `Your deals close too fast for a count of calls to settle this. Instead, ${TRIAL}`,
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
      detail: `Among leads that were worked and then won or lost, it is ${than(real.verdict)} a coin. It only looks better, with ${picks(all.result.auc)} in 100, when leads marked ${marked} count as lost.`,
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
