import type { Table } from "./types.js";
import type { Company, Effort, Tries } from "./select.js";
import { columnValues } from "./columns.js";
import { dateShare, isBlank, parseNumber } from "./values.js";

const words = (header: string) =>
  header
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[^a-zA-Z]+/g, " ")
    .toLowerCase()
    .trim();

const COMPANY =
    /^((associated|primary|parent|lead|contact|person|deal|organi[sz]ation|client) )*(company|account|organi[sz]ation|employer|business|domain|website)( (name|id|ids|domain|domain name|record id|website|url))*$/,
  FIRM = /^((firm|client)( (name|id))?|customer (name|id|account))$/,
  /** Names that could also hold a yes or no, a plan or a kind of business. */
  VAGUE = /^(.* )?(business|account|client|domain|website)$/,
  EMAIL = /(^| )(e ?mail)( address)?$/;
/** Written where nobody knew the company. These leads have nothing to do with each other. */
const NO_COMPANY =
  /^(unknown|none|other|individual|private|personal|self|self[- ]?employed|freelance(r)?|student|test|not (known|given|provided|set))$/;
/** Addresses here say nothing about where somebody works. */
const PERSONAL =
  /^(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|icloud|me|mac|aol|proton|protonmail|pm|gmx|web|mail|zoho|yandex|qq|163|126|naver|hey|fastmail)\./;
/** With fewer values than this, a column with a vague name more likely holds a size, a region or a plan. */
const COMPANIES = 10;

/**
 * Finds which leads belong to one company. Colleagues tend to be won or lost together, so ten of them tell less than ten
 * strangers do. A lead without a company stands alone. Where the company was left blank, the email address may still say it, so
 * leads belong together when they share either one.
 */
export function companies(t: Table): Company | null {
  const names = t.headers.map(words),
    read = (c: number, key: (v: string) => string) => {
      const keys = t.rows.map((r) => (isBlank(r[c] ?? "") ? "" : key(r[c]!.trim().toLowerCase()))),
        filled = keys.filter((k) => k !== "").length,
        different = new Set(keys.filter((k) => k !== "")).size;
      return { name: t.headers[c]!, keys, filled, different, vague: VAGUE.test(names[c]!) };
    };
  const named = names
    .flatMap((n, c) =>
      COMPANY.test(n) || FIRM.test(n) ? [read(c, (v) => (NO_COMPANY.test(v) ? "" : v))] : [],
    )
    .filter((x) => x.different >= (x.vague ? COMPANIES : 2) && x.different < x.filled)
    .sort((a, b) => b.filled - a.filled)[0];
  const at = names.findIndex((n) => EMAIL.test(n)),
    email =
      at < 0
        ? null
        : read(at, (v) => {
            const domain = v.split("@")[1] ?? "";
            return PERSONAL.test(domain) ? "" : domain;
          });
  const used = [named, email && email.different >= COMPANIES ? email : null].filter((x) => !!x);
  if (!used.length) return null;

  const parent = t.rows.map((_, i) => i),
    root = (i: number): number => {
      while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!;
      return i;
    };
  for (const { keys } of used) {
    const first = new Map<string, number>();
    keys.forEach((k, i) => {
      if (!k) return;
      const f = first.get(k);
      if (f === undefined) first.set(k, i);
      else parent[root(i)] = root(f);
    });
  }
  const ids = Int32Array.from(parent, (_, i) => root(i));
  if (new Set(ids).size === ids.length) return null;
  return { name: used.sort((a, b) => b.filled - a.filled)[0]!.name, ids };
}

const EFFORT = [
  /^(number of |num |total |no of )?(outbound |phone |sales )?(calls?|dials?|call attempts|contact attempts|attempts)( made| logged| count| attempts)?$/,
  /^(number of |num |total )?times (contacted|called)$/,
  /^(number of |num |total )?(sales )?(activities|touches|touchpoints|emails sent)( count| logged)?$/,
  /^(first|last|latest) (contacted|called|call|call date|contact|contact date|contacted date|outreach|outreach date|activity|activity date|sales activity date)$/,
  /^(contacted|called|worked|was contacted|was called)$/,
];

/** Finds the column that counts how often each lead was called. */
export function tries(t: Table, not: number[]): Tries | null {
  const names = t.headers.map(words);
  for (const name of EFFORT.slice(0, 3))
    for (const [column, n] of names.entries()) {
      if (not.includes(column) || !name.test(n)) continue;
      const cells = columnValues(t, column),
        values = Float64Array.from(cells, (v) => (isBlank(v) ? NaN : parseNumber(v))),
        filled = cells.filter((v) => !isBlank(v)).length,
        read = values.filter((v) => !Number.isNaN(v));
      if (read.length === filled && filled >= cells.length / 2 && new Set(read).size > 1)
        return { column, values };
    }
  return null;
}

/** What marketing and sales tools keep counting for as long as somebody works a lead. */
const GROWS =
    /(^| )(page ?views?|pages? (viewed|visited)|(web |site |website )?(visits|sessions)|clicks|clicked|opens|opened|open rate|replies|replied|bounced|activity|activities|engagements?|meetings?|calls?|dials?|touches|touchpoints?|times contacted|attempts|notes|tasks|tickets|emails? (sent|delivered)|last(?! name)|latest|recent|(days|time) (in|to|since|open)|modified|updated)( |$)/,
  EARLY = /(^| )(first|initial|original|on arrival|at (creation|arrival|signup|sign up)|day (one|1))( |$)/;

/**
 * True for a column whose value goes on changing after the lead arrived. Won leads are worked longest, so in a later export
 * they have more of everything. Newer leads show the same, so testing on those does not give it away.
 */
export const keepsGrowing = (header: string): boolean => {
  const n = words(header.replace(/1/g, " one "));
  return GROWS.test(n) && !EARLY.test(n);
};

/** Finds the column that shows whether anybody ever called a lead: a count, a date, or a yes or no. */
export function effort(t: Table, not: number[]): Effort | null {
  const names = t.headers.map(words);
  for (const name of EFFORT)
    for (const [column, n] of names.entries()) {
      if (not.includes(column) || !name.test(n)) continue;
      const cells = columnValues(t, column),
        filled = cells.filter((v) => !isBlank(v)),
        date = filled.length > 0 && dateShare(filled) > 0.8;
      const nothing = (v: string) =>
        isBlank(v) || /^(no|n|false|never)$/i.test(v.trim()) || parseNumber(v) === 0;
      if (
        !date &&
        !filled.every(
          (v) => !Number.isNaN(parseNumber(v)) || /^(yes|no|y|n|true|false|never)$/i.test(v.trim()),
        )
      )
        continue;
      if (cells.some(nothing) && !cells.every(nothing)) return { column, called: (i) => !nothing(cells[i]!) };
    }
  return null;
}
