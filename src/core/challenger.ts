import type { Challenger, Rule } from "./types.js";
import { auc, comparePaired, placements, type Groups } from "./auc.js";
import { evidence, fitBins, type Binner, type Field } from "./fields.js";
import { rng } from "./math.js";

const MAX_RULES = 5;
const MIN_GAIN = 0.005;
/** Share of leads that must have a created date for the split to go by date. */
const MOST = 0.8;
/** Ten points double the odds of a win. */
const POINTS = 10 / Math.LN2;

interface Card {
  fields: Field[];
  bins: Binner[];
  points: number[][];
}

function fit(fields: Field[], rows: number[], won: Uint8Array): Card {
  const bins = fields.map((f) => fitBins(f, rows));
  return { fields, bins, points: bins.map((b) => evidence(b, rows, won).map((e) => Math.round(e * POINTS))) };
}
const total = (c: Card, row: number) => c.bins.reduce((s, b, i) => s + c.points[i]![b.level(row)]!, 0);
const pickRows = (won: Uint8Array, rows: number[]) => Uint8Array.from(rows, (r) => won[r]!);
const countWins = (won: Uint8Array, rows: number[]) => rows.reduce((s, r) => s + won[r]!, 0);

/**
 * Builds a small points table from the oldest 70% of leads and tests it once on the newest 30%. Leads created after `cutoff` are
 * too new to judge and take no part. Nor do undated ones, unless they are many: then the split is random.
 * Rules are chosen inside the training part, using its own later slice. The test leads take no part in that.
 */
export function challenge(
  fields: Field[],
  score: Float64Array,
  won: Uint8Array,
  created: Float64Array | null,
  cutoff = Infinity,
  seed?: number,
  company: Groups | null = null,
): Challenger | string {
  if (fields.length === 0) return "There are no other usable columns to build one from.";
  let order = Array.from({ length: won.length }, (_, i) => i);
  const withDate = created ? order.filter((i) => !Number.isNaN(created[i]!)) : [];
  const dated = withDate.length >= MOST * order.length;
  const settled = order.filter((i) => !(created && created[i]! > cutoff));
  const tooNew = order.length - settled.length,
    undated = dated ? order.length - withDate.length : 0;
  if (dated)
    order = withDate.filter((i) => created![i]! <= cutoff).sort((a, b) => created![a]! - created![b]!);
  else {
    order = settled;
    const next = rng(seed);
    order = order
      .map((i) => [next(), i] as const)
      .sort((a, b) => a[0] - b[0])
      .map((x) => x[1]);
  }
  const cut = Math.floor(order.length * 0.7);
  const train = order.slice(0, cut),
    test = order.slice(cut);
  const wTrain = countWins(won, train),
    wTest = countWins(won, test);
  if (wTrain < 40 || train.length - wTrain < 40)
    return `It needs at least 40 wins and 40 losses to learn from. The 70% kept for learning have ${wTrain} wins and ${train.length - wTrain} losses.`;
  if (wTest < 20 || test.length - wTest < 20)
    return `It needs at least 20 wins and 20 losses to be tested on. The 30% kept for testing have ${wTest} wins and ${test.length - wTest} losses.`;

  const innerCut = Math.floor(train.length * 0.7);
  const inner = train.slice(0, innerCut);
  let valid = train.slice(innerCut);
  if (countWins(won, valid) < 10 || countWins(won, inner) < 20) valid = train;
  const validWon = pickRows(won, valid);

  // Score every field once, then add them one at a time while the validation slice keeps improving.
  const singles = fields
    .map((f) => {
      const c = fit([f], inner, won);
      const s = Float64Array.from(valid, (r) => total(c, r));
      return { f, s, a: placements(s, validWon).auc };
    })
    .sort((a, b) => b.a - a.a)
    .slice(0, 25);
  const chosen: Field[] = [];
  let sum = new Float64Array(valid.length);
  let best = 0.5;
  while (chosen.length < MAX_RULES) {
    let top: { f: Field; s: Float64Array; a: number } | null = null;
    for (const c of singles) {
      if (chosen.includes(c.f)) continue;
      const s = sum.map((v, i) => v + c.s[i]!);
      const a = placements(s, validWon).auc;
      if (!top || a > top.a) top = { f: c.f, s, a };
    }
    if (!top || top.a < best + MIN_GAIN) break;
    chosen.push(top.f);
    sum = top.s as Float64Array<ArrayBuffer>;
    best = top.a;
  }
  if (chosen.length === 0) return "None of the other columns predicted wins in the earlier leads.";

  const card = fit(chosen, train, won);
  const testWon = pickRows(won, test);
  const theirs = Float64Array.from(test, (r) => score[r]!);
  const ours = Float64Array.from(test, (r) => total(card, r));
  const together = company && test.map((r) => company[r]!),
    cmp = comparePaired(theirs, ours, testWon, together);
  const rules: Rule[] = card.fields.map((f, i) => ({
    column: f.name,
    bands: card.bins[i]!.labels.map((label, k) => ({
      label,
      points: card.points[i]![k]!,
      used: train.some((r) => card.bins[i]!.level(r) === k),
    }))
      .filter((b) => b.used)
      .map(({ label, points }) => ({ label, points })),
  }));
  return {
    rules,
    split: dated ? "time" : "random",
    undated,
    tooNew,
    trainLeads: train.length,
    testLeads: test.length,
    testWins: wTest,
    score: auc(theirs, testWon, together),
    challenger: auc(ours, testWon, together),
    difference: cmp.difference,
    differenceLow: cmp.low,
    differenceHigh: cmp.high,
    pValue: cmp.pValue,
    verdict:
      cmp.pValue >= 0.05 ? "no-clear-difference" : cmp.difference > 0 ? "challenger-wins" : "score-wins",
  };
}
