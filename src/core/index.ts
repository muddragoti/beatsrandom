export * from "./types.js";
export { analyze, type Options } from "./analyze.js";
export { InputError, parseCsv } from "./csv.js";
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
export { auc, comparePaired, compareIndependent, type PairedResult } from "./auc.js";
export { capacityAt } from "./lift.js";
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
  splitText,
  trendText,
  type ShareFacts,
} from "./share.js";
