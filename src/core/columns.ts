import type { Mapping, Table } from "./types.js";
import { dateShare, isBlank, noScore, readScores } from "./values.js";

/** For `Mapping.lostColumn`: nothing marks lost leads, everyone who was not won counts as lost. */
export const EVERYONE_ELSE = -2;

const YES = ["1", "yes", "y", "true", "t", "x", "✓", "✔"];
const NO = ["0", "no", "n", "false", "f"];
const WON = [
  ...YES,
  "won",
  "win",
  "closedwon",
  "converted",
  "customer",
  "success",
  "purchased",
  "bought",
  "signed",
  "booked",
  "sale",
  "paid",
  "subscribed",
];
const LOST = [
  ...NO,
  "lost",
  "loss",
  "closedlost",
  "not converted",
  "unqualified",
  "disqualified",
  "failure",
  "rejected",
  "dead",
  "no sale",
  "junk",
  "junk lead",
  "spam",
  "bad fit",
  "not a fit",
  /** A lead status that every HubSpot account starts out with. */
  "bad timing",
  "invalid",
];
/** A win only when nothing else in the column is one. Beside "Won" or "Signed", a booked lead is waiting for its meeting. */
const MAYBE_WON = "booked";
/** These also stand at the front of longer values, as in "Closed Lost - No budget" or "Won (renewal)". */
const LOST_FIRST =
    /^(lost|not (converted|qualified|interested)|unqualified|disqualified|rejected|won['’]?t|won by (a |an |the )?(competit[a-z]*|rival|other|another|someone else))([^a-z]|$)/,
  WON_FIRST = new RegExp(`^(?!${LOST_FIRST.source.slice(1)})won([^a-z]|$)`);
/** Lost before anyone tried to sell to them. Telling these from buyers is easier than telling who buys. */
const BAD_FIT =
  /^(?:lost )?(unqualified|not qualified|disqualified|junk|spam|(bad|poor|not a|no) fit|invalid|fake|bot|duplicate|test|wrong (number|person|contact)|student)([^a-z]|$)/;
/** Stages that come before an ending. The longer ones are the standard stages of HubSpot and Salesforce. */
const OPEN = [
  "in progress",
  "pending",
  "new",
  "contacted",
  "connected",
  "attempting",
  "attempted to contact",
  "qualified",
  "active",
  "discovery",
  "demo",
  "evaluation",
  "trial",
  "quote",
  "contract",
  "appointment scheduled",
  "presentation scheduled",
  "decision maker bought in",
  "contract sent",
  "prospecting",
  "qualification",
  "needs analysis",
  "value proposition",
  "id decision makers",
  "perception analysis",
  "verbal commit",
];
const OPEN_FIRST =
  /^(open|working|qualified to|proposal|negotiation|demo (scheduled|booked|done|completed)|meeting (scheduled|booked|held))( |$)/;

const SCORE_NAMES = /(^|[^a-z])(score|grade|rating|propensity|likelihood|probability|rank)([^a-z]|$)/;
const OUTCOME_NAMES =
  /(^|[^a-z])(outcome|converted|conversion|won|win|result|customer|status|stage|closed_?won|purchased|sold|bought|sale)([^a-z]|$)/;
/** Names that can mean a sale, but also a booked demo or a signed NDA. The tool asks before it uses one. */
const MAYBE_OUTCOME = /(^|[^a-z])(signed|booked|success|enrolled|subscribed)([^a-z]|$)/;
/** "Payment status" and "meeting outcome" say how something else ended. */
const OTHER_SUBJECT =
  /(^|[^a-z])(payment|invoice|billing|e ?mail|call|meeting|demo|newsletter|trial|contract|credit|task|ticket|onboarding|sync|import|survey)([^a-z]|$)/;
/** Scores, but about something other than how good a lead is. */
const OTHER_SCORE =
  /(^|[^a-z])(nps|csat|ces|promoter|satisfaction|change|changes|delta|difference|reason|reasons|notes?|version|updated|threshold)([^a-z]|$)/;
/** A score from before, or one that a bank gives. Any other score comes first. */
const OLD_SCORE = /(^|[^a-z])(previous|prior|old|former|past|initial|credit)([^a-z]|$)/;
/** "Rank 1" and "tier 1" are usually the best. */
const RANK_NAMES = /(^|[^a-z])(rank|ranking|tier|priority)([^a-z]|$)/;
const SCALE_NAMES = /(^|[^a-z])(grade|rating|class|level|band)([^a-z]|$)/;
const TIME_ZONE = /\((utc|gmt|[ecmp][sd]t|cet|cest|bst|ist|aest)[^)]*\)/g;
/** "Existing customer" says what a lead was before, not how it ended. */
const BEFORE = /(^|[^a-z])(existing|previous|former|current|past|prior)([^a-z]|$)/;
/** Dates that say when something else happened, or was hoped for. "First conversion" is a form fill in HubSpot. */
const OTHER_DATES =
  /(^|[^a-z])(first|last|latest|recent|next|activity|modified|updated|changed|edited|due|birth|expected|estimated|est|planned|projected|anticipated|forecast|target)([^a-z]|$)|^(?!.*(won|win)).*(^|[^a-z])lost([^a-z]|$)/;
const ARRIVED_NAMES =
  /(^|[^a-z])(received|submitted|submission|opened|entry|entered|sign ?up|signed up|added|registered|enquiry|inquiry)([^a-z]|$)/;
/** These arrive, start or are signed too, but they are not the lead. */
const NOT_THE_LEAD =
  /(^|[^a-z])(payment|paid|invoice|proposal|quote|contract|demo|meeting|call|email|trial|renewal|start|end|follow|crm|import(ed)?|sync(ed)?|signed|stage|status)([^a-z]|$)/;
const CLOSED_NAMES =
  /(clos|convert|won|outcome|customer|conversion).*(date|at|time|on)|(date|time).*(clos|convert|won)/;
/** The same, for a column of dates that is just called "Closed" or "Date signed". */
const CLOSED_BARE = /(^|[^a-z])(closed|won|converted|signed|purchased|sold)([^a-z]|$)/;
/** A date with one of these names marks a win. "Stage changed" or "status date" does not. */
const WON_DATE_NAMES =
  /(^|[^a-z])(won|win|convert(ed)?|conversion|customer|purchased?|subscribed|signed|sold|paid)([^a-z]|$)/;
const SEGMENT_NAMES =
  /segment|region|source|channel|industry|country|tier|size|owner|rep(resentative)?$|team/;
/** A column that is only filled for lost leads: when they were lost, or why. */
const LOST_DATE_NAME = /(^| )(lost|loss)( |$)/,
  LOST_WHY_NAME =
    /(^| )(lost|loss|disqualif[a-z]*|rejection)( |$).*(reason|why|notes?|cause)|(reason|why).*( |^)(lost|loss)( |$)/;
/** Columns that tell an open deal from a lost one: a yes or no called "Closed" or "Lost", or the stage. */
const CLOSED_FLAG = /^((is|deal|opportunity|lead) )*(closed|lost|closed lost)( numeric)?$/;
const OPEN_FLAG = /^((is|deal|opportunity|lead|still) )*open$/;
const STAGE_NAME =
  /^((lead|deal|opportunity|contact|sales|pipeline|lifecycle|current) )*(stage|status|phase)( name)?$/;
/** A yes under such a name says that the lead was not won, or was lost later. */
const NEGATED =
  /(^|[^a-z])(not|non|lost|loss|churn(ed)?|cancell?ed|competitors?|competition|refund(ed)?|unsubscribed|opted out|bounced|disqualified|rejected)([^a-z]|$)/;
/** What the name of a yes or no may hold beside its subject to be about the sale and nothing else. */
const FILLER =
    /(^| )(is|has|was|became|become|did|a|an|the|to|new|this|lead|deal|contact|opportunity|account|person|flag|numeric|yn|y n|final|finally|closed|into)(?= |$)/g,
  THE_SALE =
    /^((lost|loss|or|outcome|converted|conversion|convert|won|win|result|customer|customers|status|stage|purchased|purchase|sold|bought|sale|paying|paid) ?)+$/;

const norm = (s: string) =>
  s
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_.-]+/g, " ")
    .toLowerCase()
    .replace(TIME_ZONE, "")
    .trim();
/** "Closed - Not Converted", "closed_won" and "7 - Closed Won" mean the same as "not converted" and "won". */
const plain = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/^\d+[\s.):_-]*(?=[a-z])/, "")
    .replace(/(?<=[a-z])[\s_:/–-]+(?=[a-z])/g, " ")
    .replace(/^closed (?=.)/, "");
/** True for a value that says the lead is still being worked, such as "Working - Contacted". */
export const isOpen = (value: string): boolean => {
  const v = plain(value);
  return OPEN.includes(v) || OPEN_FIRST.test(v);
};

/** True for a loss that says the lead should never have been called, such as "Unqualified" or "Junk". */
export const isBadFit = (value: string): boolean => BAD_FIT.test(plain(value));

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

export interface OutcomeGuess {
  won: string[];
  lost: string[];
  unknown: string[];
  filledMeansWon: boolean;
  byDate: boolean;
  confident: boolean;
}

export function guessOutcome(values: string[]): OutcomeGuess {
  const d = distinct(values);
  const keys = [...d.keys()].filter((k) => k !== "");
  const blank = d.has("");
  // "Closed won (Sales Pipeline)": an ending that several values share names the pipeline, not the stage.
  const ending = (k: string) => /\s*\([^()]*\)$/.exec(k)?.[0] ?? "",
    shared = (e: string) => e !== "" && keys.filter((k) => ending(k) === e).length > 1;
  const says = (k: string, list: string[], first: RegExp) => {
    const e = ending(k),
      v = plain(shared(e) ? k.slice(0, -e.length) : k);
    return list.includes(v) || first.test(v);
  };
  let won = keys.filter((k) => says(k, WON, WON_FIRST));
  if (won.some((k) => !YES.includes(k) && plain(k) !== MAYBE_WON))
    won = won.filter((k) => plain(k) !== MAYBE_WON);
  const lost = keys.filter((k) => says(k, LOST, LOST_FIRST));
  const unknown = keys.filter((k) => !won.includes(k) && !lost.includes(k));
  const dates = keys.length > 0 && dateShare(keys) === 1;
  if (blank && ((won.length > 0 && lost.length === 0 && unknown.length === 0) || dates)) {
    return { won: [], lost: [], unknown: [], filledMeansWon: true, byDate: dates, confident: true };
  }
  // "Lead stage" columns: a customer stage plus stages that are neither. Unknown stays unknown.
  return {
    won,
    lost,
    unknown,
    filledMeansWon: false,
    byDate: false,
    confident: won.length > 0 && lost.length > 0 && unknown.every(isOpen),
  };
}

const cleaned = (header: string) =>
  norm(header)
    .replace(/[^a-z ]/g, "")
    .trim();
const isWord = (v: string) => !YES.includes(v) && !NO.includes(v);

type ReadOutcome = Required<
  Pick<Mapping, "outcome" | "won" | "lost" | "filledMeansWon" | "lostColumn" | "lostFilled">
>;
/** A row or two filed wrongly does not change what a column is about. */
const HARDLY_ANY = 0.1,
  PLENTY = 30;

/**
 * What a column says as the outcome. When it only knows wins, as HubSpot's lifecycle stage and a "Date won" do, losses may be
 * marked in another one: a "Date lost", or a status.
 */
export function readOutcome(t: Table, column: number): ReadOutcome {
  const values = columnValues(t, column),
    g = guessOutcome(values),
    out = {
      outcome: column,
      won: g.won,
      lost: g.lost,
      filledMeansWon: g.filledMeansWon,
      lostColumn: -1,
      lostFilled: false,
    };
  if (g.lost.some(isWord) || !(g.won.length || g.filledMeansWon)) return out;
  const wins = values.map((v) => (g.filledMeansWon ? !isBlank(v) : g.won.includes(v.trim().toLowerCase())));
  /** A column that marks losses marks some of the others, and hardly any win. */
  const marks = (v: string[], says: (cell: string) => boolean) => {
    let won = 0,
      wonMarked = 0,
      marked = 0;
    v.forEach((cell, i) => {
      if (wins[i]) won++;
      if (!says(cell)) return;
      if (wins[i]) wonMarked++;
      else marked++;
    });
    return (
      marked > 0 && marked >= Math.min(PLENTY, HARDLY_ANY * (v.length - won)) && wonMarked <= HARDLY_ANY * won
    );
  };
  for (const [i, h] of t.headers.entries()) {
    if (i === column || !LOST_DATE_NAME.test(cleaned(h))) continue;
    const v = columnValues(t, i);
    if (dateShare(firstFilled(v)) > 0.8 && marks(v, (cell) => !isBlank(cell)))
      return { ...out, lost: [], lostColumn: i, lostFilled: true };
  }
  // A plain "no" is a loss of a kind. Whether it means "not yet" is asked later, see openColumn and doubts.ts.
  if (g.lost.length) return out;
  for (const [i, h] of t.headers.entries()) {
    if (i === column || !STAGE_NAME.test(cleaned(h))) continue;
    const v = columnValues(t, i),
      lost = guessOutcome(v).lost.filter(isWord);
    if (lost.length && marks(v, (cell) => lost.includes(cell.trim().toLowerCase())))
      return { ...out, lost, lostColumn: i };
  }
  return out;
}

/** The column that says why leads were lost. It is blank for a lead that is still open. */
export const lostReason = (t: Table, not: number[]): number =>
  t.headers.findIndex((h, i) => !not.includes(i) && LOST_WHY_NAME.test(cleaned(h)));

/** The lead's status, when it shows some leads as still being worked. */
export function statusWithOpen(t: Table, not: number[]): number {
  return t.headers.findIndex(
    (h, i) =>
      !not.includes(i) &&
      STAGE_NAME.test(cleaned(h)) &&
      [...distinct(columnValues(t, i)).keys()].some(isOpen),
  );
}

/** A yes or no that says whether a lead is still being worked, under a name that could mean something else too. */
export const activeFlag = (t: Table, not: number[]): number =>
  t.headers.findIndex((h, i) => {
    if (
      not.includes(i) ||
      !/^((is|deal|opportunity|lead|still) )*(active|in pipeline|in progress|being worked)$/.test(cleaned(h))
    )
      return false;
    const keys = [...distinct(columnValues(t, i)).keys()].filter((k) => k !== "");
    return keys.length > 0 && keys.every((k) => YES.includes(k) || NO.includes(k));
  });

/** A status with words this tool does not know, and those of them that leads which were not won have there. */
export function strangeStatus(
  t: Table,
  not: number[],
  won: (row: number) => boolean,
): { column: number; values: string[] } | null {
  for (const [i, h] of t.headers.entries()) {
    if (not.includes(i) || !STAGE_NAME.test(cleaned(h))) continue;
    const cells = columnValues(t, i),
      g = guessOutcome(cells),
      wins = new Set<string>(),
      rest = new Set<string>();
    if (g.lost.length || g.unknown.length > 30) continue;
    cells.forEach((v, row) => (won(row) ? wins : rest).add(v.trim().toLowerCase()));
    const values = [...rest].filter((v) => !isBlank(v) && !wins.has(v) && !isOpen(v));
    // A blank among the others is one more thing nobody can be sure about.
    if (values.length > 1 || (values.length === 1 && [...rest].some((v) => isBlank(v) || isOpen(v))))
      return { column: i, values: [...rest].some(isBlank) ? [...values, ""] : values };
  }
  return null;
}

/** True when two columns name mostly the same leads as won. */
function sameWins(t: Table, a: number, b: number): boolean {
  const wins = (c: number) => {
    const g = guessOutcome(columnValues(t, c)),
      won = new Set(g.won);
    return t.rows.map((r) => {
      const v = r[c] ?? "";
      return g.filledMeansWon ? !isBlank(v) : won.has(v.trim().toLowerCase());
    });
  };
  const x = wins(a),
    y = wins(b);
  let both = 0,
    either = 0;
  x.forEach((v, i) => {
    if (v && y[i]) both++;
    if (v || y[i]) either++;
  });
  return both >= 0.8 * either;
}

/** Ranks at or below this rest on a name that can mean something else. */
const WEAK = 5;
/** A column that has a word for won, but none for lost. */
const ONLY_WINS = 6;

/** How strongly a column looks like the outcome. Zero means it does not. */
function outcomeRank(header: string, values: string[]): number {
  const g = guessOutcome(values),
    name = norm(header),
    stage = /(^|[^a-z])(stage|status)([^a-z]|$)/.test(name);
  if (g.byDate) return WON_DATE_NAMES.test(name) && !OTHER_DATES.test(name) && !stage ? 7 : 0;
  if (BEFORE.test(name)) return 0;
  const answers = [...distinct(values).keys()].filter((k) => k !== ""),
    yesNo = answers.length > 0 && answers.every((k) => YES.includes(k) || NO.includes(k));
  if (yesNo && NEGATED.test(name) && !/(^|[^a-z])(won|win)([^a-z]|$)/.test(name)) return 0;
  if (OTHER_SUBJECT.test(name) && (OUTCOME_NAMES.test(name) || MAYBE_OUTCOME.test(name)))
    return g.filledMeansWon || (g.won.length > 0 && g.lost.length > 0) ? WEAK - 1 : 0;
  // "Customer" with a yes says who bought. "Customer portal access" does not.
  const about = norm(header)
      .replace(/[^a-z]+/g, " ")
      .replace(FILLER, "")
      .replace(/\s+/g, " ")
      .trim(),
    clear = OUTCOME_NAMES.test(name) && (!yesNo || about === "" || THE_SALE.test(about)),
    named = clear || OUTCOME_NAMES.test(name) || MAYBE_OUTCOME.test(name),
    flag = g.won.every((w) => YES.includes(w)),
    words = g.won.length > 0 && g.lost.length > 0;
  // Without a telling name, only a column that itself says won, lost or converted will do. A yes or no could be about anything.
  if (!named)
    return words && [...g.won, ...g.lost].some((v) => /won|win|lost|loss|converted/.test(v)) ? 13 : 0;
  if (g.filledMeansWon) return clear ? 8 : WEAK;
  if (words && !flag) return clear ? 14 + (g.confident ? 0.5 : 0) : WEAK;
  if (words && g.confident) return clear ? 12 : WEAK;
  return g.won.length > 0 && clear ? ONLY_WINS : 0;
}

/** A win or two filed under the wrong stage does not change what a column is about. */
const NEARLY_ALL = 0.9;

/**
 * Finds a column that tells which leads are still open, for an outcome that only says yes or no. There, "no" can mean "not yet".
 * A row is open unless it holds one of the `decided` values there. Null when the file has no such column.
 *
 * The name is not enough. "Lead Status" may say how the deal stands, or only whether the lead was qualified. So the wins have
 * to agree: in a column about the deal, a won lead is not filed under a value that open and lost leads have too.
 */
export function openColumn(
  t: Table,
  not: number[],
  won: (row: number) => boolean,
): { column: number; decided: Set<string> } | null {
  const agrees = (values: string[], decided: Set<string>, lostOnly = false) => {
    const all = new Map<string, number>(),
      wins = new Map<string, number>();
    let total = 0,
      fits = 0;
    values.forEach((v, i) => {
      const k = isBlank(v) ? "" : v.trim().toLowerCase();
      all.set(k, (all.get(k) ?? 0) + 1);
      if (won(i)) {
        wins.set(k, (wins.get(k) ?? 0) + 1);
        total++;
      }
    });
    for (const [k, n] of wins)
      if (lostOnly ? !decided.has(k) : decided.has(k) || (k !== "" && n >= NEARLY_ALL * all.get(k)!))
        fits += n;
    return total > 0 && fits >= NEARLY_ALL * total;
  };
  const names = t.headers.map(cleaned);
  const find = (
    name: RegExp,
    ok: (values: string[]) => boolean,
    fits: (values: string[], name: string) => boolean,
  ) =>
    names.findIndex((h, i) => {
      if (not.includes(i) || !name.test(h)) return false;
      const v = columnValues(t, i);
      return ok(v) && fits(v, h);
    });
  const ended = (v: string[]) => {
    const g = guessOutcome(v);
    return new Set([...g.won, ...g.lost, "closed"]);
  };
  const flag = find(
    CLOSED_FLAG,
    (v) => {
      const keys = [...distinct(v).keys()].filter((k) => k !== "");
      return keys.length > 0 && keys.every((k) => YES.includes(k) || NO.includes(k));
    },
    (v, name) => agrees(v, new Set(YES), name.includes("lost")),
  );
  if (flag >= 0) return { column: flag, decided: new Set(YES) };
  const open = find(
    OPEN_FLAG,
    (v) => {
      const keys = [...distinct(v).keys()].filter((k) => k !== "");
      return keys.length > 1 && keys.every((k) => YES.includes(k) || NO.includes(k));
    },
    (v) => agrees(v, new Set(NO)),
  );
  if (open >= 0) return { column: open, decided: new Set(NO) };
  const stage = find(
    STAGE_NAME,
    (v) => distinct(v).has("closed") || guessOutcome(v).lost.some((k) => !isNo(k)),
    (v) => agrees(v, ended(v)),
  );
  return stage < 0 ? null : { column: stage, decided: ended(columnValues(t, stage)) };
}
/** True for a header such as "Lead Score" or "HubSpot lead score". Nothing else has to be asked then. */
export const isLeadScore = (header: string): boolean => /(^|[^a-z])lead score([^a-z]|$)/.test(norm(header));
/** True for a score that is not the one in use, going by its name. */
export const isOldScore = (header: string): boolean => OLD_SCORE.test(norm(header));
/** True when the header itself says that 1 is the best. */
export const saysOneIsBest = (header: string): boolean =>
  /(^|[^0-9])1 ?(=|is|:|means|-) ?(the )?(best|top|highest|hottest|strongest)/i.test(header);
/** Under these names, anything that is filled in shows that somebody still works the lead. */
const NEXT_STEP = /^((sales|deal|opportunity|lead) )*next (step|action|activity|task|move)s?$/,
  NEXT_DATE =
    /^((sales|deal|lead) )*(next|follow ?up|call ?back|revisit)( (step|action|activity|task|contact|call|meeting|follow ?up))?( (date|on|by|due|due date|time))?$/;
export const nextStepColumn = (t: Table, not: number[]): number =>
  t.headers.findIndex((h, i) => !not.includes(i) && NEXT_STEP.test(cleaned(h)));
export const nextDateColumn = (t: Table, not: number[]): number =>
  t.headers.findIndex((h, i) => {
    if (not.includes(i) || !NEXT_DATE.test(cleaned(h).replace(/-/g, " "))) return false;
    const v = firstFilled(columnValues(t, i), 200);
    return v.length > 0 && dateShare(v) > 0.8;
  });
/** True for a rank, a tier, or a short scale of grades in numbers, where 1 is often the best. */
export const isRank = (header: string, distinctNumbers = Infinity): boolean =>
  RANK_NAMES.test(norm(header)) || (distinctNumbers <= 10 && SCALE_NAMES.test(norm(header)));
/** How much a name sounds like the part it could play. 0 is not at all. */
function likeScore(n: string): number {
  if (!SCORE_NAMES.test(n) || OTHER_SCORE.test(n)) return 0;
  return OLD_SCORE.test(n) ? 0.5 : 1 + Number(/score/.test(n)) + Number(/lead/.test(n));
}
function likeClosed(n: string): number {
  if (OTHER_DATES.test(n)) return 0;
  if (CLOSED_NAMES.test(n)) return /clos|won/.test(n) ? 3 : 2;
  return CLOSED_BARE.test(n) ? 1 : 0;
}
function likeCreated(n: string): number {
  if (OTHER_DATES.test(n)) return 0;
  if (NOT_THE_LEAD.test(n)) return /creat/.test(n) ? 1 : 0;
  if (/creat/.test(n)) return /(^|[^a-z])(account|company|owner|user|list)([^a-z]|$)/.test(n) ? 1 : 4;
  if (/^(lead )?date$|became a lead/.test(n)) return 3;
  if (ARRIVED_NAMES.test(n)) return 2;
  const other = CLOSED_NAMES.test(n) || WON_DATE_NAMES.test(n);
  return !other && /(^|[^a-z])(date|time|timestamp)([^a-z]|$)/.test(n) ? 1 : 0;
}
const likeOutcome = (n: string): boolean =>
  (OUTCOME_NAMES.test(n) || MAYBE_OUTCOME.test(n) || CLOSED_FLAG.test(n) || OPEN_FLAG.test(n)) &&
  !OTHER_SUBJECT.test(n);

/** True when a column could have been used in place of what `map` uses, going by its name alone. `chosen` parts are settled. */
export function couldPlayAPart(
  t: Table,
  column: number,
  map: Mapping,
  chosen: (part: keyof Mapping) => boolean,
) {
  const at = (c: number) => norm(t.headers[c] ?? ""),
    n = at(column),
    rivals = (part: "score" | "created" | "outcomeDate", like: (n: string) => number) =>
      !chosen(part) && like(n) > 0 && like(n) >= like(at(map[part]));
  return (
    rivals("score", likeScore) ||
    rivals("created", likeCreated) ||
    rivals("outcomeDate", likeClosed) ||
    (!chosen("outcome") && likeOutcome(n)) ||
    (!chosen("segment") && map.segment < 0 && SEGMENT_NAMES.test(n))
  );
}
/** True for any column that sounds like a score, so that one score is not built from another. */
export const isScoreName = (header: string): boolean => SCORE_NAMES.test(norm(header));
/** True for a column that also says how leads ended. */
export const tellsOutcome = (t: Table, column: number): boolean =>
  outcomeRank(t.headers[column]!, columnValues(t, column)) > WEAK;
export const isNo = (value: string): boolean => NO.includes(value.trim().toLowerCase());
/** True when losses are only marked by a plain "no" or a blank. */
export const saysOnlyNo = (map: Mapping): boolean =>
  (map.lostColumn ?? -1) === -1 && (map.filledMeansWon || map.lost.every(isNo));

/** Enough cells to tell what a column holds. In a file sorted by date, the first rows may be blank. */
function firstFilled(values: string[], max = 2000): string[] {
  const out: string[] = [];
  for (const v of values) {
    if (!isBlank(v)) out.push(v);
    if (out.length === max) break;
  }
  return out;
}
/** A column that is called a date but holds none that can be read, with an example. */
export function unreadDates(t: Table): { column: string; example: string } | null {
  for (const [i, h] of t.headers.entries()) {
    if (!/(^|[^a-z])(date|created)([^a-z]|$)/.test(norm(h))) continue;
    const v = firstFilled(columnValues(t, i), 200);
    if (v.length && dateShare(v) <= 0.5) return { column: h, example: v[0]!.trim() };
  }
  return null;
}
/** A column that is called a score, with an example of a value in it that is no score this tool can read. */
export function unreadScore(t: Table): { column: string; example: string } | null {
  for (const [i, h] of t.headers.entries()) {
    if (!SCORE_NAMES.test(norm(h)) || OTHER_SCORE.test(norm(h))) continue;
    const v = firstFilled(columnValues(t, i), 200).filter((x) => !noScore(x)),
      read = readScores(v, t.delimiter).values,
      bad = v.findIndex((_, k) => Number.isNaN(read[k]!));
    if (bad >= 0) return { column: h, example: v[bad]!.trim() };
  }
  return null;
}
/** True when the file holds dates at all, whatever they are called. */
export const hasDates = (t: Table): boolean =>
  t.headers.some((_, i) => {
    const v = firstFilled(columnValues(t, i), 200);
    return v.length > 0 && dateShare(v) > 0.8;
  });

/** Proposes a role for each column from its name and its values. The person can override every choice. */
export function detectMapping(t: Table): Mapping {
  const taken = new Set<number>();
  /** Columns that could play a role: best name first, then the fullest, then in the order of the file. */
  const find = (
    rank: (name: string) => number,
    fits: (filled: string[], all: string[]) => boolean,
  ): { i: number }[] => {
    const found = t.headers
      .map((h, i) => ({ i, rank: taken.has(i) ? 0 : rank(norm(h)) }))
      .filter((c) => {
        if (c.rank <= 0) return false;
        const all = columnValues(t, c.i);
        return fits(firstFilled(all), all);
      })
      .map((c) => ({ ...c, filled: columnValues(t, c.i).filter((v) => !isBlank(v)).length }))
      .sort((a, b) => b.rank - a.rank || b.filled - a.filled);
    if (found.length) taken.add(found[0]!.i);
    return found;
  };
  const best = (found: { i: number }[]) => found[0]?.i ?? -1;
  const dates = (v: string[]) => dateShare(v) > 0.8;

  // Outcome first: a column whose values say won and lost is the strongest signal in the file.
  const ranks = t.headers.map((h, i) => outcomeRank(h, columnValues(t, i)));
  const top = Math.max(0, ...ranks),
    outcome = top > 0 ? ranks.indexOf(top) : -1;
  // Other columns that could be the outcome too. The report checks whether they would change the answer.
  // One that only knows wins cannot be read alone, but it must not name other winners than a yes or no does.
  const flagged = top > ONLY_WINS && top < 13;
  const rivals = ranks.flatMap((r, i) =>
    top > 0 &&
    i !== outcome &&
    (r >= Math.min(12, top) || (flagged && r === ONLY_WINS && !sameWins(t, outcome, i)))
      ? [i]
      : [],
  );
  if (outcome >= 0) taken.add(outcome);

  const scores = find(likeScore, (filled) => {
    const v = filled.filter((x) => !noScore(x));
    return (
      v.length > 0 &&
      dateShare(v) <= 0.5 &&
      readScores(v, t.delimiter).values.filter((x) => !Number.isNaN(x)).length / v.length > 0.8
    );
  });
  const score = best(scores),
    scoreRivals = scores.slice(1).map((c) => c.i);
  const read =
    outcome >= 0
      ? readOutcome(t, outcome)
      : { outcome, won: [], lost: [], filledMeansWon: false, lostColumn: -1, lostFilled: false };
  const byDate = outcome >= 0 && guessOutcome(columnValues(t, outcome)).byDate;
  const closes = best(find(likeClosed, dates));
  const outcomeDate = closes < 0 && byDate ? outcome : closes;
  const created = best(find(likeCreated, dates));
  const segment = best(
    find(
      (n) => Number(SEGMENT_NAMES.test(n)),
      (_, all) => {
        const n = distinct(all.slice(0, 2000), 31).size;
        return n >= 2 && n <= 30;
      },
    ),
  );

  return { score, created, outcomeDate, segment, rivals, scoreRivals, ...read, weak: top > 0 && top <= WEAK };
}
