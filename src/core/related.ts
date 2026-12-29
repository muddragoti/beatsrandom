import type { Table } from "./types.js";
import type { Company, Effort } from "./select.js";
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
  EMAIL = /(^| )(e ?mail)( address)?$/;
/** Addresses here say nothing about where somebody works. */
const PERSONAL =
  /^(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|icloud|me|mac|aol|proton|protonmail|pm|gmx|web|mail|zoho|yandex|qq|163|126|naver|hey|fastmail)\./;
/** With fewer companies than this, the column more likely holds a size, a region or a plan. */
const COMPANIES = 30;

/**
 * Finds which leads belong to one company. Colleagues tend to be won or lost together, so ten of them tell less than ten
 * strangers do. A lead without a company stands alone.
 */
export function companies(t: Table): Company | null {
  const read = (c: number, key: (v: string) => string) => {
    const seen = new Map<string, number>(),
      ids = new Int32Array(t.rows.length);
    let alone = 0,
      filled = 0;
    t.rows.forEach((r, i) => {
      const k = isBlank(r[c] ?? "") ? "" : key(r[c]!.trim().toLowerCase());
      if (!k) {
        ids[i] = t.rows.length + alone++;
        return;
      }
      filled++;
      ids[i] = seen.get(k) ?? seen.size;
      seen.set(k, ids[i]!);
    });
    return seen.size >= COMPANIES && seen.size < filled ? { name: t.headers[c]!, ids, filled } : null;
  };
  const names = t.headers.map(words),
    found = names
      .flatMap((n, c) => (COMPANY.test(n) ? [read(c, (v) => v)] : []))
      .filter((x) => x !== null)
      .sort((a, b) => b.filled - a.filled);
  if (found[0]) return found[0];
  const email = names.findIndex((n) => EMAIL.test(n));
  return email < 0
    ? null
    : read(email, (v) => {
        const at = v.split("@")[1] ?? "";
        return PERSONAL.test(at) ? "" : at;
      });
}

const EFFORT = [
  /^(number of |num |total |no of )?(outbound |phone |sales )?(calls?|dials?|call attempts|contact attempts|attempts)( made| logged| count| attempts)?$/,
  /^(number of |num |total )?times (contacted|called)$/,
  /^(number of |num |total )?(sales )?(activities|touches|touchpoints)( count| logged)?$/,
  /^(first|last|latest) (contacted|called|call|call date|contact|contact date|contacted date|outreach|outreach date|activity|activity date|sales activity date)$/,
  /^(contacted|called|worked|was contacted|was called)$/,
];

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
