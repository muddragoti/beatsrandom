import type { Rebuilt } from "./history.js";

/** A parsed spreadsheet. Every cell is kept as text until a column is interpreted. */
export interface Table {
  headers: string[];
  rows: string[][];
  delimiter: string;
  warnings: string[];
  /** Columns of a workbook with formulas that have no result yet. Their blanks are no blanks. */
  unsolved?: string[];
}

/** Which column plays which part. Indexes into `Table.headers`; -1 means "not provided". */
export interface Mapping {
  score: number;
  outcome: number;
  created: number;
  outcomeDate: number;
  segment: number;
  /** Outcome values (trimmed, lower case) that count as a win. */
  won: string[];
  /** Outcome values that count as a loss. Anything in neither list is left out. */
  lost: string[];
  /** Treat every filled outcome cell as a win and every blank one as a loss. */
  filledMeansWon: boolean;
  /** The column that marks lost leads, when the outcome only knows wins. `lost` then holds values of this column.
   * -1 when there is none, and EVERYONE_ELSE when a person said that all leads not won were lost. */
  lostColumn?: number;
  /** Any value in `lostColumn` means lost, as in a column of lost dates. `lost` is not used then. */
  lostFilled?: boolean;
  /** The outcome was picked by a name that can mean something else, such as "Booked". */
  weak?: boolean;
  /** A person has looked at the values that mean lost. A plain "no" stays in doubt until `lostColumn` says what it means. */
  sure?: boolean;
  /** Only leads created on this day or later count, in milliseconds since 1970. For a score that was changed. */
  since?: number;
  /** Another score in the same file, to be compared with the first. */
  versus?: number;
  /** The column that says which leads belong to one company. -1 when none does. Left out, the column is found by its name. */
  company?: number;
  /** Other columns that could be the outcome, or the score. Leave them out, or empty, once a person has chosen. */
  rivals?: number[];
  scoreRivals?: number[];
}

export interface Interval {
  low: number;
  high: number;
}

export interface AucResult extends Interval {
  auc: number;
  se: number;
  wins: number;
  losses: number;
}

export type VerdictKind =
  | "not-enough-data"
  | "unclear"
  | "too-bad"
  | "backwards"
  | "no-better"
  | "cannot-tell"
  | "barely"
  | "useful"
  | "strong"
  | "too-good"
  /** It tells buyers from leads that were never a fit, but not from the ones that were worked and lost. */
  | "fit-not-buyers"
  /** It only looks good because low scores were never called. */
  | "called-not-buyers"
  /** High scores were called more, and a total of calls cannot say whether that or the score explains the wins. */
  | "calls-or-score"
  /** Groups follow the score so closely that nobody can tell from the file which of the two came first. */
  | "groups-or-score"
  /** Some groups score higher and win more, but among leads of one group it is no help. */
  | "groups-not-leads"
  /** No better than a coin over all leads, but the few best-scored ones do win far more often. */
  | "top-only"
  /** Nearly every loss was a bad fit, or was never called, so nothing shows whether it can tell who buys. */
  | "buyers-untested";

export interface Verdict {
  kind: VerdictKind;
  title: string;
  detail: string;
  /** What would settle an open question. */
  ask?: string;
}

export interface Band {
  label: string;
  leads: number;
  wins: number;
  rate: number;
  low: number;
  high: number;
  /** Win rate divided by the overall win rate. */
  lift: number;
}

export interface CapacityPoint {
  share: number;
  leads: number;
  /** Expected wins found when working this many leads in score order. */
  found: number;
  low: number;
  high: number;
  /** Wins found when working the same number of leads in random order. */
  random: number;
}

/** The best-scored few, when they win far more often than the rest although the score as a whole hardly helps. */
export interface TopGroup {
  leads: number;
  wins: number;
  rate: number;
  /** The win rate of all other leads. */
  rest: number;
}

export interface Leak {
  column: string;
  /** "same" is the outcome in other words, such as a stage beside a yes or no. */
  level: "leak" | "check" | "same";
  reason: string;
  /** Share of win/loss pairs this column alone ranks correctly, 0.5 to 1. */
  power: number;
}

export interface Rule {
  column: string;
  bands: { label: string; points: number }[];
}

export interface Challenger {
  rules: Rule[];
  split: "time" | "random";
  /** Leads kept out of this test: no created date, or too new to judge. */
  undated: number;
  tooNew: number;
  trainLeads: number;
  testLeads: number;
  testWins: number;
  score: AucResult;
  challenger: AucResult;
  /** Challenger minus current score, on the same held-out leads. */
  difference: number;
  differenceLow: number;
  differenceHigh: number;
  pValue: number;
  verdict: "challenger-wins" | "score-wins" | "no-clear-difference";
}

/** Two scores judged on the same leads. */
export interface Versus {
  column: string;
  /** Leads that have both scores. */
  leads: number;
  score: AucResult;
  other: AucResult;
  /** The other score minus the first, with its range. */
  difference: number;
  differenceLow: number;
  differenceHigh: number;
  pValue: number;
  /** The one that is clearly ahead, whatever the reason. */
  ahead: "score" | "other" | null;
  /** The one to use. Null when neither is ahead, or when something else explains the lead. */
  better: "score" | "other" | null;
  /** Why the one that is ahead is not called better, or what a closer look shows when none is. Empty when there is nothing to say. */
  doubt: string;
  /** Names of columns that were turned around, because 1 seems to be the best there. */
  turned: string[];
}

export interface Cohort {
  label: string;
  leads: number;
  wins: number;
  result: AucResult | null;
  immature: boolean;
}

/** `adjustedP` is null when the group, or everyone else, had too few results to compare. */
export interface Segment {
  name: string;
  leads: number;
  wins: number;
  result: AucResult | null;
  adjustedP: number | null;
  flagged: boolean;
}

export interface CalibrationBin {
  predicted: number;
  observed: number;
  leads: number;
  low: number;
  high: number;
}

export interface Maturity {
  medianDays: number;
  p90Days: number;
  /** Leads without a created date that were left out along with them. */
  undated: number;
  /** Leads younger than `p90Days`. Many of the wins among them have not happened yet. */
  immatureLeads: number;
  /** True when there were so many of them that the whole report leaves them out. */
  setAside: boolean;
  /** The result without them, and with them. */
  matured: AucResult | null;
  everyone: AucResult | null;
}

/** What the best-scored fifth of leads holds of the money won. */
export interface Money extends Interval {
  column: string;
  /** Between 0 and 1. */
  share: number;
}

export interface Report {
  version: 1;
  rowsRead: number;
  leads: number;
  wins: number;
  losses: number;
  /** The values that counted as won and as lost, most common first. */
  counted: Record<"won" | "lost", { value: string; leads: number }[]>;
  /** What the answer rests on and the file cannot confirm. Belongs right beside the verdict. */
  caveats: string[];
  /** Groups where the score does not beat a coin, although it does so overall. */
  exceptions: string[];
  /** Null when the file has no usable amounts. */
  money: Money | null;
  excluded: { reason: string; count: number }[];
  /** The names of the columns that were used. Null when there was none. */
  columns: Record<
    "score" | "outcome" | "lost" | "created" | "closed" | "segment" | "company" | "calls",
    string | null
  >;
  scoreKind: ScoreKind;
  distinctScores: number;
  /** Null when there is nothing to compare, or when the file could be read in two ways that disagree. */
  result: AucResult | null;
  verdict: Verdict;
  /** One thing to do with the answer, in a sentence or two. Empty when the verdict already asks for something. */
  next: string;
  bands: Band[];
  bandsAre: "tenths" | "values";
  capacity: CapacityPoint[];
  calibration: CalibrationBin[] | null;
  cohorts: Cohort[];
  cohortTrend: { early: AucResult; late: AucResult; pValue: number } | null;
  maturity: Maturity | null;
  /** Weeks between the first and last created date. */
  weeks: number | null;
  segments: Segment[];
  /** Groups that were neither compared nor listed. */
  segmentsLeftOut: number;
  leaks: Leak[];
  challenger: Challenger | null;
  challengerSkipped: string | null;
  versus: Versus | null;
  /** Set when scores were put back to the day each lead arrived. */
  rebuilt: Rebuilt | null;
  /** Columns kept out of the points table, because they go on growing while a lead is worked. */
  growing: string[];
  top: TopGroup | null;
  /** The lowest score, when the file seems to hold only leads above a cut-off. */
  cutAt: number | null;
  warnings: string[];
}

export type ScoreKind = "number" | "percent" | "grade" | "word";
