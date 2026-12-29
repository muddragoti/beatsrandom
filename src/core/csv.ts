import type { Table } from "./types.js";
import { fromSerials, NA, naIsBlank } from "./values.js";

export class InputError extends Error {}

const DELIMITERS = [",", ";", "\t", "|"] as const;

/** Only a name can tell the day number 45678 from any other number. */
const DATE_NAME = /(^|[^a-z])(date|created|closed|converted)([^a-z]|$)/i;

/** Text from the bytes of a file. Excel also writes UTF-16, and older versions the Windows character set. */
export function decode(bytes: Uint8Array): string {
  const is = (a: number, b: number) => bytes[0] === a && bytes[1] === b;
  if (is(0xff, 0xfe)) return new TextDecoder("utf-16le").decode(bytes);
  if (is(0xfe, 0xff)) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** The number of cells that most rows have. */
function usualWidth(rows: string[][]): number {
  const n = new Map<number, number>();
  for (const r of rows) n.set(r.length, (n.get(r.length) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? 0;
}

/** Picks the delimiter that splits the first lines into the most consistent number of cells. */
export function detectDelimiter(text: string): string {
  let best = ",";
  let bestScore = 0;
  for (const d of DELIMITERS) {
    const rows = parseRows(text, d, 20),
      counts = rows.map((r) => r.length);
    // A title above the table has no delimiter in it.
    const first = (counts[0] ?? 0) > 1 ? counts[0]! : usualWidth(rows);
    if (first < 2) continue;
    const same = counts.filter((c) => c === first).length / counts.length;
    const score = same * 1000 + first;
    if (score > bestScore) {
      bestScore = score;
      best = d;
    }
  }
  return best;
}

/** Reports put a title, a date and who ran them above the column names. */
const TITLE_ROWS = 15;

/** A swallowed row looks like the rows around it. This many in one cell are not a note that happens to hold commas. */
const SWALLOWED = 3;

/**
 * RFC 4180 parser: quotes, doubled quotes, line breaks inside quotes, LF, CRLF and CR.
 * With `strict` it stops at a quote that was opened by mistake, which would otherwise swallow the rows after it.
 */
export function parseRows(text: string, delimiter: string, limit = Infinity, strict = false): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let opened = 0;
  let i = 0;
  const stray = () => {
    const line = text.slice(0, opened).split(/\r\n|\n|\r/).length;
    return new InputError(
      `A quote mark (") on line ${line} is not closed where it should be, so the rows after it cannot be read. Remove that mark and try again.`,
    );
  };
  const end = () => {
    row.push(cell);
    cell = "";
    if (row.length > 1 || row[0]!.trim() !== "") rows.push(row);
    row = [];
  };
  while (i < text.length && rows.length < limit) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i++;
        if (strict && /[\r\n]/.test(cell)) {
          let next = i;
          while (text[next] === " ") next++;
          const inside = cell.split(/\r\n|\n|\r/).slice(1, -1),
            width = rows[0]?.length;
          if (
            ![undefined, delimiter, "\r", "\n"].includes(text[next]) ||
            (inside.length >= SWALLOWED && inside.every((l) => l.split(delimiter).length === width))
          )
            throw stray();
        }
        continue;
      }
      const next = text.indexOf('"', i);
      const stop = next === -1 ? text.length : next;
      cell += text.slice(i, stop);
      i = stop;
      continue;
    }
    if (c === '"' && cell.trim() === "") {
      cell = "";
      quoted = true;
      opened = i++;
      continue;
    }
    if (c === delimiter) {
      row.push(cell);
      cell = "";
      i++;
      continue;
    }
    if (c === "\n" || c === "\r") {
      end();
      i += c === "\r" && text[i + 1] === "\n" ? 2 : 1;
      continue;
    }
    cell += c;
    i++;
  }
  if (strict && quoted) throw stray();
  if (rows.length < limit && (cell !== "" || row.length > 0)) end();
  return rows;
}

export function parseCsv(input: string): Table {
  let text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  if (text.trim() === "")
    throw new InputError("This file is empty. Export your leads as a CSV and try again.");
  if (text.startsWith("PK\u0003\u0004"))
    throw new InputError("This is an Excel workbook, not text. Read its bytes with readTable.");
  if (text.slice(0, 2000).includes("\u0000"))
    throw new InputError("This file is not plain text. Export it as a CSV in UTF-8 and try again.");
  // Excel sometimes writes the delimiter on the first line.
  const sep = /^sep=(.)\r?\n/i.exec(text);
  if (sep) text = text.slice(sep[0].length);
  const delimiter = sep?.[1] ?? detectDelimiter(text);
  return tableOf(parseRows(text, delimiter, Infinity, true), delimiter);
}

/** Finds the row of column names, and tidies what is under it. */
export function tableOf(all: string[][], delimiter: string): Table {
  if (!all.length) throw new InputError("This file is empty. Export your leads and try again.");
  const warnings: string[] = [];
  // Half the usual cells or fewer are no row of column names.
  const usual = usualWidth(all),
    start = all
      .slice(0, TITLE_ROWS + 1)
      .findIndex((r) => r.filter((c) => c.trim() !== "").length > Math.max(1, usual / 2));
  if (start > 0) {
    all.splice(0, start);
    warnings.push(
      `${start === 1 ? "The first line was" : `The first ${start} lines were`} taken for a title above the table and left out.`,
    );
  }
  const head = all[0];
  if (!head || head.length < 2)
    throw new InputError(
      "Only one column was found. The file needs at least a score column and an outcome column.",
    );
  if (all.length < 2) throw new InputError("The file has column names but no rows under them.");
  const seen = new Map<string, number>();
  const headers = head.map((h, i) => {
    const name = h.trim() || `Column ${i + 1}`;
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    return n === 1 ? name : `${name} (${n})`;
  });
  let ragged = 0;
  const rows = all.slice(1).map((r) => {
    if (r.length === headers.length) return r;
    ragged++;
    return headers.map((_, i) => r[i] ?? "");
  });
  headers.forEach((_, c) => {
    if (rows.some((r) => NA.test(r[c]!)) && naIsBlank(rows.map((r) => r[c]!)))
      for (const r of rows) if (NA.test(r[c]!)) r[c] = "";
  });
  headers.forEach((h, c) => {
    if (!DATE_NAME.test(h.replace(/([a-z])([A-Z])/g, "$1 $2"))) return;
    fromSerials(rows.map((r) => r[c]!))?.forEach((v, i) => (rows[i]![c] = v));
  });
  if (ragged > 0)
    warnings.push(
      `${ragged} ${ragged === 1 ? "row has" : "rows have"} a different number of cells from the header. Missing cells were treated as blank.`,
    );
  return { headers, rows, delimiter, warnings };
}
