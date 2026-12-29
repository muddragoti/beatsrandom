import type { ScoreKind } from "./types.js";

const BLANKS = new Set(["", "-", "--", "n/a", "na", "null", "none", "nan", "undefined", "(blank)", "(no value)", "#n/a"]);
export const isBlank = (s: string): boolean => BLANKS.has(s.trim().toLowerCase());

/** Reads "1,234.5", "1.234,5", "45%", "$1,200" and plain numbers. NaN when it is not a number. */
export function parseNumber(raw: string, decimalComma = false): number {
  let s = raw.trim().replace(/^[$€£₹]\s?/, "").replace(/\s?%$/, "").replace(/[\u00a0 ]/g, "");
  if (s === "") return NaN;
  if (decimalComma) {
    if (!/^[-+]?(\d{1,3}(\.\d{3})+|\d+)(,\d+)?$/.test(s) && !/^[-+]?\d*\.?\d+(e[-+]?\d+)?$/i.test(s)) return NaN;
    if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  } else {
    if (!/^[-+]?((\d{1,3}(,\d{3})+|\d+)(\.\d*)?|\.\d+)(e[-+]?\d+)?$/i.test(s)) return NaN;
    s = s.replace(/,/g, "");
  }
  return Number(s);
}

/** True when a column uses a comma as its decimal mark. */
export function usesDecimalComma(values: string[], delimiter: string): boolean {
  if (delimiter === ",") return values.some((v) => /^\s*[-+]?\d+,(\d{1,2}|\d{4,})\s*%?\s*$/.test(v));
  return values.some((v) => /^\s*[-+]?[\d.]*\d,\d+\s*%?\s*$/.test(v));
}

const WORDS: Record<string, number> = {
  "very cold": 0, cold: 1, cool: 1.5, "very low": 0, low: 1, medium: 2, med: 2, moderate: 2, warm: 2, high: 3, hot: 3, "very high": 4, "very hot": 4,
};

/** Letter grades: A best, F worst; "+" and "-" shift within a letter; A1 to D4 rank by letter, then number. */
export function parseGrade(raw: string): number {
  const m = /^([A-F])\s?([+-]|[1-5])?$/i.exec(raw.trim());
  if (!m) return NaN;
  const letter = 5 - (m[1]!.toUpperCase().charCodeAt(0) - 65);
  const mod = m[2];
  if (!mod) return letter * 10;
  if (mod === "+") return letter * 10 + 3;
  if (mod === "-") return letter * 10 - 3;
  return letter * 10 + (3 - Number(mod));
}

export interface ScoreColumn { values: Float64Array; kind: ScoreKind; unreadable: number; blank: number }

export function readScores(raw: string[], delimiter = ","): ScoreColumn {
  const filled = raw.filter((v) => !isBlank(v));
  const comma = usesDecimalComma(filled, delimiter);
  const readers: [ScoreKind, (s: string) => number][] = [
    ["number", (s) => parseNumber(s, comma)],
    ["grade", parseGrade],
    ["word", (s) => WORDS[s.trim().toLowerCase()] ?? NaN],
  ];
  let best = readers[0]!;
  let bestHits = -1;
  for (const r of readers) {
    let hits = 0;
    for (const v of filled) if (!Number.isNaN(r[1](v))) hits++;
    if (hits > bestHits) { bestHits = hits; best = r; }
  }
  const values = new Float64Array(raw.length).fill(NaN);
  let blank = 0;
  let unreadable = 0;
  raw.forEach((v, i) => {
    if (isBlank(v)) { blank++; return; }
    const n = best[1](v);
    if (Number.isFinite(n)) values[i] = n; else unreadable++;
  });
  const percent = best[0] === "number" && filled.length > 0 && filled.filter((v) => v.trim().endsWith("%")).length > filled.length / 2;
  return { values, kind: percent ? "percent" : best[0], unreadable, blank };
}

const DAY = 86_400_000;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function utc(y: number, m: number, d: number, h = 0, mi = 0, s = 0): number {
  const t = Date.UTC(y, m - 1, d, h, mi, s);
  const back = new Date(t);
  return back.getUTCMonth() === m - 1 && back.getUTCDate() === d ? t : NaN;
}

/** Parses one date. Returns milliseconds since 1970 in UTC, or NaN. */
export function parseDate(raw: string, dayFirst = false): number {
  const s = raw.trim();
  if (/^1\d{12}$/.test(s)) return Number(s);
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/i.exec(s);
  if (m) {
    const base = utc(+m[1]!, +m[2]!, +m[3]!, +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
    const z = m[7];
    if (!z || z.toUpperCase() === "Z") return base;
    const sign = z[0] === "-" ? 1 : -1;
    return base + sign * (Number(z.slice(1, 3)) * 60 + Number(z.slice(-2))) * 60_000;
  }
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?:,?\s+(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?)?$/i.exec(s);
  if (m) {
    const y = m[3]!.length === 2 ? 2000 + +m[3]! : +m[3]!;
    let h = +(m[4] ?? 0);
    if (m[6]?.toLowerCase() === "pm" && h < 12) h += 12;
    if (m[6]?.toLowerCase() === "am" && h === 12) h = 0;
    return dayFirst ? utc(y, +m[2]!, +m[1]!, h, +(m[5] ?? 0)) : utc(y, +m[1]!, +m[2]!, h, +(m[5] ?? 0));
  }
  m = /^(\d{1,2})[ -]([a-z]{3})[a-z]*[ -,]+(\d{4})$/i.exec(s);
  if (m) return utc(+m[3]!, MONTHS.indexOf(m[2]!.toLowerCase()) + 1, +m[1]!);
  m = /^([a-z]{3})[a-z]* (\d{1,2}),? (\d{4})$/i.exec(s);
  if (m) return utc(+m[3]!, MONTHS.indexOf(m[1]!.toLowerCase()) + 1, +m[2]!);
  return NaN;
}

export interface DateColumn { values: Float64Array; ambiguous: boolean; dayFirst: boolean; readable: number }

/** Reads a date column, deciding day-first or month-first from the values themselves. */
export function readDates(raw: string[]): DateColumn {
  let dayFirst = false;
  let monthFirst = false;
  let slashed = false;
  for (const v of raw) {
    const m = /^\s*(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/.exec(v);
    if (!m) continue;
    slashed = true;
    if (+m[1]! > 12) dayFirst = true;
    if (+m[2]! > 12) monthFirst = true;
  }
  const values = new Float64Array(raw.length).fill(NaN);
  let readable = 0;
  raw.forEach((v, i) => {
    if (isBlank(v)) return;
    const t = parseDate(v, dayFirst && !monthFirst);
    if (!Number.isNaN(t)) { values[i] = t; readable++; }
  });
  return { values, ambiguous: slashed && dayFirst === monthFirst, dayFirst: dayFirst && !monthFirst, readable };
}

export { DAY };
