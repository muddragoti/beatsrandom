import type { AucResult, Report } from "./types.js";
import { compareIndependent } from "./auc.js";
import { picks, span } from "./verdict.js";

/** What an earlier report has to hold to be compared with. */
export type Before = { result: AucResult };

/**
 * Whether a score got worse since an earlier check. The two should not share leads. Where they do, a real change shows later,
 * but none is made up.
 */
export function sinceLast(before: Before, now: Report): { worse: boolean; text: string } | null {
  if (!now.result) return null;
  const a = before.result,
    b = now.result,
    sure = compareIndependent(a, b) < 0.05,
    from = `It was ${picks(a.auc)} in 100 at the last check (likely range ${span(a.low, a.high)}) and is ${picks(b.auc)} now.`;
  return {
    worse: sure && b.auc < a.auc,
    text: !sure
      ? `${from} A difference that size could be luck.`
      : b.auc < a.auc
        ? `${from} It clearly got worse. Find out what changed before anyone calls by it.`
        : `${from} It clearly got better.`,
  };
}
