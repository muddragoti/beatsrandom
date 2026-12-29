import type { ScoreKind } from "./types.js";

const BLANKS = new Set([
  "",
  "-",
  "--",
  "n/a",
  "null",
  "none",
  "nan",
  "undefined",
  "(blank)",
  "(no value)",
  "#n/a",
]);
export const isBlank = (s: string): boolean => BLANKS.has(s.trim().toLowerCase());

type Mark = "," | ".";
interface Written {
  sign: string;
  body: string;
  power: string;
  /** The mark before the decimals, if the value itself settles it. */ decimal: Mark | null;
  /** "1,234" or "1.234": thousands or decimals? */ unclear: Mark | null;
}

function written(raw: string): Written | null {
  const s = raw
    .trim()
    .replace(/^[$€£₹]\s?/, "")
    .replace(/\s?%$/, "")
    .replace(/\s/g, ""); // any space can mark thousands, narrow ones too
  const m = /^([-+]?)([\d.,]*\d[\d.,]*)(e[-+]?\d+)?$/i.exec(s);
  if (!m) return null;
  const body = m[2]!,
    out = { sign: m[1]!, body, power: m[3] ?? "", decimal: null, unclear: null };
  const commas = body.split(",").length - 1,
    dots = body.split(".").length - 1;
  if (commas && dots) return { ...out, decimal: body.lastIndexOf(",") > body.lastIndexOf(".") ? "," : "." };
  if (commas + dots === 0) return out;
  const mark: Mark = commas ? "," : ".";
  if (commas + dots > 1) return { ...out, decimal: mark === "," ? "." : "," };
  if (/^[1-9]\d{0,2}[.,]\d{3}$/.test(body) && !raw.trim().endsWith("%")) return { ...out, unclear: mark };
  return { ...out, decimal: mark };
}

/**
 * Reads "1,234.5", "1.234,5", "45%", "$1,200" and plain numbers. `decimalComma` settles "1,234" and "1.234", which could be
 * either. NaN when it is not a number.
 */
export function parseNumber(raw: string, decimalComma = false): number {
  const w = written(raw);
  if (!w) return NaN;
  const decimal = w.decimal ?? (decimalComma ? "," : "."),
    [whole = "", part = "", ...more] = w.body.split(decimal);
  const plain = /^\d*$/.test(whole)
    ? whole
    : /^\d{1,3}([.,]\d{3})+$/.test(whole)
      ? whole.replace(/[.,]/g, "")
      : "x";
  return more.length === 0 && /^\d*$/.test(part) ? Number(`${w.sign}${plain}.${part || "0"}${w.power}`) : NaN;
}

export interface NumberFormat {
  decimalComma: boolean;
  /** The other reading is possible too. */ unsure: boolean;
}

/**
 * Decides how to read values such as "1,234" from the rest of the column. A clear "12,5" or "1.234,5" beside it settles it.
 * So do whole numbers from 100 to 999 with none of 1,000 or more left unmarked: then the mark is for thousands.
 */
export function numberFormat(values: string[], delimiter = ","): NumberFormat {
  let comma = 0,
    dot = 0,
    commaUnclear = 0,
    dotUnclear = 0,
    plain = -1;
  for (const v of values) {
    const w = written(v);
    if (!w) continue;
    if (w.decimal === ",") comma++;
    else if (w.decimal === ".") dot++;
    else if (w.unclear === ",") commaUnclear++;
    else if (w.unclear === ".") dotUnclear++;
    else plain = Math.max(plain, Number(w.body));
  }
  const thousands = plain >= 100 && plain < 1000;
  if (commaUnclear + dotUnclear === 0) return { decimalComma: comma > dot, unsure: false };
  if (comma && dot) return { decimalComma: comma > dot, unsure: true };
  // One "12,5" among hundreds of "1,234" is more likely a slip than the rule.
  if (comma)
    return commaUnclear > 19 * comma
      ? { decimalComma: false, unsure: true }
      : { decimalComma: true, unsure: false };
  if (dot)
    return dotUnclear > 19 * dot
      ? { decimalComma: true, unsure: true }
      : { decimalComma: false, unsure: false };
  if (commaUnclear && dotUnclear) return { decimalComma: false, unsure: true };
  if (commaUnclear) return { decimalComma: false, unsure: plain >= 0 && !thousands };
  return { decimalComma: thousands, unsure: plain >= 0 && !(thousands && delimiter !== ",") };
}

const WORDS: Record<string, number> = {
  "very cold": 0,
  cold: 1,
  cool: 1.5,
  "very low": 0,
  low: 1,
  medium: 2,
  med: 2,
  moderate: 2,
  warm: 2,
  high: 3,
  hot: 3,
  "very high": 4,
  "very hot": 4,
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

export interface ScoreColumn {
  values: Float64Array;
  kind: ScoreKind;
  /** The second way to read the same numbers, when the column does not settle which is right. */
  other: Float64Array | null;
}

export function readScores(raw: string[], delimiter = ","): ScoreColumn {
  const filled = raw.filter((v) => !isBlank(v));
  const format = numberFormat(filled, delimiter);
  const readers: [ScoreKind, (s: string) => number][] = [
    ["number", (s) => parseNumber(s, format.decimalComma)],
    ["grade", parseGrade],
    ["word", (s) => WORDS[s.trim().toLowerCase()] ?? NaN],
  ];
  let best = readers[0]!;
  let bestHits = -1;
  for (const r of readers) {
    let hits = 0;
    for (const v of filled) if (!Number.isNaN(r[1](v))) hits++;
    if (hits > bestHits) {
      bestHits = hits;
      best = r;
    }
  }
  const readAll = (f: (s: string) => number) =>
    Float64Array.from(raw, (v) => {
      const n = isBlank(v) ? NaN : f(v);
      return Number.isFinite(n) ? n : NaN;
    });
  const percent =
    best[0] === "number" &&
    filled.length > 0 &&
    filled.filter((v) => v.trim().endsWith("%")).length > filled.length / 2;
  return {
    values: readAll(best[1]),
    kind: percent ? "percent" : best[0],
    other:
      best[0] === "number" && format.unsure ? readAll((s) => parseNumber(s, !format.decimalComma)) : null,
  };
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
  let m =
    /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/i.exec(
      s,
    );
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

export interface DateColumn {
  values: Float64Array;
  ambiguous: boolean;
  dayFirst: boolean;
  readable: number;
}

/** Reads a date column, deciding day-first or month-first from the values themselves, or from `hint` when they do not say. */
export function readDates(raw: string[], hint = false): DateColumn {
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
  const ambiguous = slashed && dayFirst === monthFirst,
    first = ambiguous ? hint : dayFirst;
  const values = new Float64Array(raw.length).fill(NaN);
  let readable = 0;
  raw.forEach((v, i) => {
    if (isBlank(v)) return;
    const t = parseDate(v, first);
    if (!Number.isNaN(t)) {
      values[i] = t;
      readable++;
    }
  });
  return { values, ambiguous, dayFirst: first, readable };
}

/** "NA" is a blank among numbers and dates. Among words it can be a value, such as North America. */
export function naIsBlank(raw: string[]): boolean {
  const rest = raw.filter((v) => !isBlank(v) && !NA.test(v)).slice(0, 2000);
  return (
    rest.length > 0 &&
    Math.max(rest.filter((v) => !Number.isNaN(parseNumber(v))).length / rest.length, dateShare(rest)) > 0.8
  );
}
export const NA = /^\s*na\s*$/i;

/** Share of the filled cells that are dates. */
export function dateShare(raw: string[]): number {
  const filled = raw.filter((v) => !isBlank(v));
  return filled.length === 0 ? 0 : readDates(filled).readable / filled.length;
}

export { DAY };
