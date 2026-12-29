export * from "./types.js";
export { analyze, type Options } from "./analyze.js";
export { decode, InputError, parseCsv } from "./csv.js";
export { readTable } from "./read.js";
export {
  detectMapping,
  distinct,
  guessOutcome,
  readOutcome,
  columnValues,
  isOpen,
  EVERYONE_ELSE,
  type OutcomeGuess,
} from "./columns.js";
export { auc, aucWithin, comparePaired, compareIndependent, type PairedResult } from "./auc.js";
export { capacityAt } from "./lift.js";
export { rebuild, type Rebuilt } from "./history.js";
export { sinceLast, type Before } from "./since.js";
export { answered, picks, span, MIN_WINS, MIN_LOSSES } from "./verdict.js";
export {
  between,
  shareFacts,
  shareSvg,
  toMarkdown,
  challengerText,
  columnsText,
  countedText,
  moneyText,
  segmentText,
  settledText,
  dayText,
  pairText,
  payoff,
  rateText,
  versusText,
  splitText,
  growingText,
  trendText,
  type ShareFacts,
} from "./share.js";
