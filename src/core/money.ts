import type { Money, Table } from "./types.js";
import type { Groups } from "./auc.js";
import { columnValues, distinct } from "./columns.js";
import { quantile, rng } from "./math.js";
import { isBlank, numberFormat, parseNumber } from "./values.js";

const AMOUNT = /(^|[^a-z])(amount|revenue|value|deal size|acv|arr|mrr|tcv)([^a-z]|$)/;
/** Of several amounts, the one that names the deal comes first, and then a plain "Amount". */
const OF_THE_DEAL = /(^|[^a-z])(deal|won|closed|opportunity)([^a-z]|$)/,
  PLAIN = /^(total )?amount( in company currency)?$/;
/** Money, but not what the deal brought in. "Annual Revenue" is the size of the lead's own company. */
const OTHER_MONEY =
  /(^|[^a-z])(annual|company|account|expected|estimated|potential|projected|predicted|weighted|forecast|budget|target|goal|spend|cost|currency|lost|score|probability|discount|refund(ed)?|tax|vat|fee|fees|commission|balance|due|overdue|open|pipeline|list|competitors?|previous|lifetime)([^a-z]|$)/;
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
  const rank = (name: string) => (PLAIN.test(name) ? 1 : OF_THE_DEAL.test(name) ? 0 : 2),
    candidates = t.headers
      .map((h, c) => ({ h, c, name: named(h) }))
      .filter((x) => AMOUNT.test(x.name) && (!OTHER_MONEY.test(x.name) || PLAIN.test(x.name)))
      .sort((a, b) => rank(a.name) - rank(b.name) || a.c - b.c);
  for (const { h, c } of candidates) {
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
 * Leads that tie at the edge of that fifth count in part. The range comes from drawing the won deals again, by company where
 * leads belong to companies.
 */
export function moneyInTopFifth(
  t: Table,
  rows: number[],
  score: ArrayLike<number>,
  won: ArrayLike<number>,
  seed?: number,
  company: Groups | null = null,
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
  const deals: { amount: number; inside: number; of: number }[] = [];
  rows.forEach((row, i) => {
    const amount = found.values.get(row);
    if (won[i] && amount !== undefined)
      deals.push({
        amount,
        inside: score[i]! > edge ? 1 : score[i] === edge ? (places - above) / level : 0,
        of: company ? company[i]! : i,
      });
  });
  // What each company brought in, and how much of it sits in the top fifth.
  const sums = new Map<number, { all: number; top: number }>();
  for (const d of deals) {
    const s = sums.get(d.of) ?? { all: 0, top: 0 };
    s.all += d.amount;
    s.top += d.amount * d.inside;
    sums.set(d.of, s);
  }
  const each = [...sums.values()];
  const share = (at: (i: number) => { all: number; top: number }) => {
    let all = 0,
      top = 0;
    for (let i = 0; i < each.length; i++) {
      const d = at(i);
      all += d.all;
      top += d.top;
    }
    return all > 0 ? top / all : 0;
  };
  if (!deals.some((d) => d.amount > 0)) return null;
  const next = rng(seed),
    draws = Array.from({ length: each.length > MANY_DEALS ? FEWER : RESAMPLES }, () =>
      share(() => each[(next() * each.length) | 0]!),
    ).sort((a, b) => a - b);
  return {
    column: found.column,
    share: share((i) => each[i]!),
    low: quantile(draws, 0.025),
    high: quantile(draws, 0.975),
  };
}
