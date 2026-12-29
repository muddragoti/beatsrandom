import type { Money, Table } from "./types.js";
import { columnValues, distinct } from "./columns.js";
import { quantile, rng } from "./math.js";
import { isBlank, numberFormat, parseNumber } from "./values.js";

const AMOUNT = /(^|[^a-z])(amount|revenue|value|deal size|acv|arr|mrr|tcv)([^a-z]|$)/;
/** Money, but not what the deal brought in. "Annual Revenue" is the size of the lead's own company. */
const OTHER_MONEY =
  /(^|[^a-z])(annual|company|expected|weighted|forecast|budget|target|spend|cost|currency|lost|score|probability)([^a-z]|$)/;
/** Fewer won amounts than this say too little. */
const ENOUGH = 30;
/** Draws for the range. Thousands of deals need fewer, because their range is narrow anyway. */
const RESAMPLES = 1000,
  FEWER = 300,
  MANY_DEALS = 5000;

const named = (h: string) =>
  h
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_.-]+/g, " ")
    .toLowerCase();

/** The amounts of won deals, by row of the table. Null when no column holds them in one currency. */
function amounts(t: Table, winners: number[]): { column: string; values: Map<number, number> } | null {
  const mixed = t.headers.some(
    (h, i) =>
      /currency/i.test(h) &&
      distinct(
        columnValues(t, i).filter((v) => !isBlank(v)),
        2,
      ).size > 1,
  );
  if (mixed) return null;
  for (const [c, h] of t.headers.entries()) {
    const name = named(h);
    if (!AMOUNT.test(name) || OTHER_MONEY.test(name)) continue;
    const cells = winners.map((row) => [row, t.rows[row]![c] ?? ""] as const).filter(([, v]) => !isBlank(v)),
      signs = new Set(cells.flatMap(([, v]) => v.match(/[$€£₹¥]/g) ?? []));
    if (signs.size > 1 || cells.length < ENOUGH || cells.length < winners.length / 2) continue;
    const { decimalComma, unsure } = numberFormat(
        cells.map(([, v]) => v),
        t.delimiter,
      ),
      values = new Map(cells.map(([row, v]) => [row, parseNumber(v, decimalComma)]));
    if (unsure || [...values.values()].some((v) => !(v >= 0))) continue;
    return { column: h, values };
  }
  return null;
}

/**
 * The share of all money won that sits in the best-scored fifth of leads. A score can find most deals and miss the big ones.
 * Leads that tie at the edge of that fifth count in part. The range comes from drawing the won deals again.
 */
export function moneyInTopFifth(
  t: Table,
  rows: number[],
  score: ArrayLike<number>,
  won: ArrayLike<number>,
  seed?: number,
): Money | null {
  const found = amounts(
    t,
    rows.filter((_, i) => won[i]),
  );
  if (!found) return null;
  const sorted = Array.from(score).sort((a, b) => b - a),
    places = rows.length / 5,
    edge = sorted[Math.min(sorted.length, Math.ceil(places)) - 1]!,
    above = sorted.filter((s) => s > edge).length,
    level = sorted.filter((s) => s === edge).length;
  const deals: { amount: number; inside: number }[] = [];
  rows.forEach((row, i) => {
    const amount = found.values.get(row);
    if (won[i] && amount !== undefined)
      deals.push({
        amount,
        inside: score[i]! > edge ? 1 : score[i] === edge ? (places - above) / level : 0,
      });
  });
  const share = (at: (i: number) => { amount: number; inside: number }) => {
    let all = 0,
      top = 0;
    for (let i = 0; i < deals.length; i++) {
      const d = at(i);
      all += d.amount;
      top += d.amount * d.inside;
    }
    return all > 0 ? top / all : 0;
  };
  if (!deals.some((d) => d.amount > 0)) return null;
  const next = rng(seed),
    draws = Array.from({ length: deals.length > MANY_DEALS ? FEWER : RESAMPLES }, () =>
      share(() => deals[(next() * deals.length) | 0]!),
    ).sort((a, b) => a - b);
  return {
    column: found.column,
    share: share((i) => deals[i]!),
    low: quantile(draws, 0.025),
    high: quantile(draws, 0.975),
  };
}
