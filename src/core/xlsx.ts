import { InputError, tableOf } from "./csv.js";
import type { Table } from "./types.js";

/**
 * Reads one sheet of an Excel workbook, which is a zip file of XML files. Only what a list of leads needs: text, numbers,
 * dates and yes or no. Formulas count with the result that Excel stored beside them. Where one is missing, the
 * table says so, because a missing score or date must not pass for a blank.
 */

const CANNOT =
  "This Excel workbook could not be read. Open it, save the sheet with your leads as a CSV, and try that.";
/** More text than this in one part would not fit in the memory of a browser tab. */
const MOST = 400e6;

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** Where each file inside the zip starts, from the list at its end. */
function parts(zip: Uint8Array): Map<string, { method: number; from: number; size: number }> {
  const v = view(zip),
    found = new Map<string, { method: number; from: number; size: number }>();
  let end = zip.length - 22;
  // A comment of up to 65,535 bytes may follow.
  while (end >= 0 && end > zip.length - 65558 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0 || v.getUint32(end, true) !== 0x06054b50) throw new InputError(CANNOT);
  let at = v.getUint32(end + 16, true);
  for (let n = v.getUint16(end + 10, true); n > 0; n--) {
    if (v.getUint32(at, true) !== 0x02014b50) throw new InputError(CANNOT);
    const name = v.getUint16(at + 28, true),
      local = v.getUint32(at + 42, true);
    found.set(new TextDecoder().decode(zip.subarray(at + 46, at + 46 + name)), {
      method: v.getUint16(at + 10, true),
      from: local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true),
      size: v.getUint32(at + 20, true),
    });
    at += 46 + name + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
  }
  return found;
}

async function unpack(zip: Uint8Array, p: { method: number; from: number; size: number }): Promise<string> {
  const packed = zip.slice(p.from, p.from + p.size);
  if (p.method === 0) return new TextDecoder().decode(packed);
  if (p.method !== 8) throw new InputError(CANNOT);
  const reader = new Blob([packed]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader(),
    text = new TextDecoder(),
    out: string[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MOST)
      throw new InputError(
        "This workbook is too large to read here. Save the sheet with your leads as a CSV, and try that.",
      );
    out.push(text.decode(value, { stream: true }));
  }
  return out.join("") + text.decode();
}

const ENTITY: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
/** The text that a piece of XML stands for. */
function plain(xml: string): string {
  let s = xml;
  if (s.includes("&"))
    s = s.replace(
      /&(?:#x([\da-f]{1,6})|#(\d{1,7})|(\w+));/gi,
      (all, hex?: string, dec?: string, name?: string) => {
        if (name) return ENTITY[name] ?? all;
        const code = hex ? parseInt(hex, 16) : Number(dec);
        return code <= 0x10ffff ? String.fromCodePoint(code) : all;
      },
    );
  if (s.includes("\r")) s = s.replace(/\r\n?/g, "\n"); // as XML asks
  if (s.includes("_x"))
    s = s.replace(/_x([\dA-F]{4})_/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  return s;
}

/** Calls back for every tag, with its name but not its prefix, its attributes, and the text in front of it. */
function eachTag(xml: string, tag: (name: string, attributes: string, before: string) => void): void {
  if (xml.includes("<!"))
    xml = xml.replace(/<!--[^]*?-->|<!\[CDATA\[([^]*?)\]\]>/g, (_, text?: string) =>
      (text ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"),
    );
  let i = 0;
  for (;;) {
    const open = xml.indexOf("<", i);
    let close = xml.indexOf(">", open);
    if (open < 0 || close < 0) return;
    const closing = xml.charCodeAt(open + 1) === 47; // a slash
    let from = open + (closing ? 2 : 1),
      to = from;
    for (; to < close; to++) {
      const c = xml.charCodeAt(to);
      if (c === 58)
        from = to + 1; // a colon ends the prefix
      else if (c <= 32 || c === 47) break;
    }
    // A value in quotes may hold the sign that ends a tag.
    let quote = 0;
    for (let k = to; k < close || quote; k++) {
      const c = xml.charCodeAt(k);
      if (Number.isNaN(c)) return;
      if (quote ? c === quote : c === 34 || c === 39) quote = quote ? 0 : c;
      if (!quote && k >= close) {
        close = xml.indexOf(">", k);
        if (close < 0) return;
      }
    }
    const name = xml.slice(from, to);
    tag(closing ? `/${name}` : name, xml.slice(to, close), xml.slice(i, open));
    i = close + 1;
  }
}
const patterns = new Map<string, RegExp>();
function attribute(attributes: string, name: string): string | undefined {
  let pattern = patterns.get(name);
  if (!pattern)
    patterns.set(name, (pattern = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`)));
  const m = pattern.exec(attributes),
    value = m?.[1] ?? m?.[2];
  return value === undefined ? undefined : plain(value);
}

function sharedText(xml: string): string[] {
  const all: string[] = [];
  let text = "",
    reading = false; // the text of phonetic hints is not part of the cell
  eachTag(xml, (name, attributes, before) => {
    if (name === "si") {
      text = "";
      reading = false;
      if (attributes.endsWith("/")) all.push("");
    } else if (name === "/si") all.push(plain(text));
    else if (name === "rPh") reading = true;
    else if (name === "/rPh") reading = false;
    else if (name === "/t" && !reading) text += before;
  });
  return all;
}

/** Excel stores a date as a number, and only the format of the cell says so. */
function dateStyles(xml: string): boolean[] {
  const codes = new Map<number, string>(),
    styles: boolean[] = [];
  let inside = false;
  eachTag(xml, (name, attributes) => {
    if (name === "numFmt")
      codes.set(Number(attribute(attributes, "numFmtId")), attribute(attributes, "formatCode") ?? "");
    else if (name === "cellXfs") inside = true;
    else if (name === "/cellXfs") inside = false;
    else if (name === "xf" && inside) {
      const id = Number(attribute(attributes, "numFmtId") ?? 0),
        code = codes.get(id)?.replace(/"[^"]*"|\\.|\[[^\]]*\]|_.|\*./g, "");
      styles.push(
        code === undefined
          ? (id >= 14 && id <= 17) || id === 22 || (id >= 27 && id <= 36) || (id >= 50 && id <= 58)
          : /[yd]/i.test(code),
      );
    }
  });
  return styles;
}

function dateText(serial: number, since1904: boolean): string {
  // Excel believes that 1900 was a leap year. From March 1900 on, counting from 30 December 1899 makes up for it.
  const day = Date.UTC(1899, 11, 30) + (since1904 ? 1462 : 0) * 864e5,
    iso = new Date(day + Math.round(serial * 86400) * 1000).toISOString();
  return Number.isInteger(serial) ? iso.slice(0, 10) : iso.slice(0, 19).replace("T", " ");
}

/** The number as text, without the noise of binary fractions, and never in a form that could mean a thousand. */
function numberText(v: string): string {
  if (/^-?\d{1,15}$/.test(v)) return v;
  const n = Number(v);
  if (v.trim() === "" || !Number.isFinite(n)) return v;
  let s = String(Number(n.toPrecision(15)));
  if (s.includes("e"))
    s = Math.abs(n) >= 1 ? BigInt(Math.round(n)).toString() : n.toFixed(20).replace(/\.?0+$/, "");
  return /^-?\d{1,3}\.\d{3}$/.test(s) ? `${s}0` : s;
}

function columnOf(reference: string): number {
  let n = 0;
  for (const c of reference) {
    const code = c.charCodeAt(0) - 64;
    if (code < 1 || code > 26) break;
    n = n * 26 + code;
  }
  return n - 1;
}

/** Excel has no more columns than this. */
const COLUMNS = 16384;

interface Sheet {
  rows: string[][];
  /** For each column of `rows`, how many formulas have no stored result, how many have 0, and how many there are. */
  formulas: { empty: number; zero: number; all: number }[];
}

function sheetRows(xml: string, shared: string[], dates: boolean[], since1904: boolean): Sheet {
  // Only the cells that hold something. A single value far to the right must not make every row as wide.
  const found: [number, string][][] = [],
    columns = new Set<number>(),
    formulas = new Map<number, { empty: number; zero: number; all: number }>();
  let row: [number, string][] = [],
    column = -1,
    type = "",
    style = 0,
    value = "",
    phonetic = false,
    formula = false;
  const put = () => {
    if (formula && column >= 0 && column < COLUMNS) {
      const f = formulas.get(column) ?? { empty: 0, zero: 0, all: 0 };
      f.all++;
      if (value === "0" && type !== "s") f.zero++;
      // A formula whose result is an empty text says so.
      if (value === "" && type !== "str") f.empty++;
      formulas.set(column, f);
    }
    if (value === "") return;
    let text: string;
    if (type === "s") text = shared[Number(value)] ?? "";
    else if (type === "b") text = /^(1|true)$/i.test(value.trim()) ? "TRUE" : "FALSE";
    else if (type === "e") text = "";
    else if (type === "" || type === "n") {
      const n = Number(value);
      text = dates[style] && n >= 1 && n < 2958466 ? dateText(n, since1904) : numberText(value);
    } else if (type === "d") text = value.replace("T", " ");
    else text = plain(value);
    if (text === "" || column < 0 || column >= COLUMNS) return;
    row.push([column, text]);
  };
  eachTag(xml, (name, attributes, before) => {
    if (name === "row") {
      row = [];
      column = -1;
    } else if (name === "/row") {
      if (row.some(([, c]) => c.trim() !== "")) {
        found.push(row);
        for (const [c] of row) columns.add(c);
      }
    } else if (name === "c") {
      const r = attribute(attributes, "r");
      column = r ? columnOf(r) : column + 1;
      type = attribute(attributes, "t") ?? "";
      style = Number(attribute(attributes, "s") ?? 0);
      value = "";
      formula = false;
    } else if (name === "f") formula = true;
    else if (name === "rPh") phonetic = true;
    else if (name === "/rPh") phonetic = false;
    else if (name === "/v" || (name === "/t" && !phonetic)) value += before;
    else if (name === "/c") put();
  });
  const all = [...columns].sort((a, b) => a - b),
    place = new Map(all.map((c, i) => [c, i]));
  const rows = found.map((r) => {
    const cells = Array<string>(all.length).fill("");
    for (const [c, text] of r) cells[place.get(c)!] = text;
    return cells;
  });
  return { rows, formulas: all.map((c) => formulas.get(c) ?? { empty: 0, zero: 0, all: 0 }) };
}

/** The sheet with the most rows that is not hidden. If there is a choice, a note says which one was read. */
export async function readWorkbook(zip: Uint8Array): Promise<Table> {
  try {
    // Office treats names that differ only in capitals as one file.
    const inside = new Map([...parts(zip)].map(([name, p]) => [name.toLowerCase(), p])),
      open = async (path: string) => {
        const p = inside.get(path.toLowerCase());
        return p ? unpack(zip, p) : "";
      },
      book = await open("xl/workbook.xml"),
      targets = new Map<string, string>(),
      sheets: { name: string; path: string }[] = [];
    const other = { sharedStrings: "xl/sharedStrings.xml", styles: "xl/styles.xml" };
    let since1904 = false,
      later = false;
    eachTag(await open("xl/_rels/workbook.xml.rels"), (name, a) => {
      if (name !== "Relationship") return;
      const target = attribute(a, "Target") ?? "";
      const path = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
      targets.set(attribute(a, "Id") ?? "", path);
      // The workbook says where its texts and styles are. The usual place is only a habit.
      const kind = /\/(sharedStrings|styles)$/.exec(attribute(a, "Type") ?? "")?.[1];
      if (kind) other[kind as keyof typeof other] = path;
    });
    eachTag(book, (name, a) => {
      // Set by programs that leave the calculating to Excel.
      if (name === "calcPr") later = /^(1|true)$/.test(attribute(a, "fullCalcOnLoad") ?? "");
      if (name === "workbookPr") since1904 = /^(1|true)$/.test(attribute(a, "date1904") ?? "");
      if (name !== "sheet" || /hidden/i.test(attribute(a, "state") ?? "")) return;
      const path = targets.get(attribute(a, "\\w+:id") ?? "");
      if (path && inside.has(path.toLowerCase())) sheets.push({ name: attribute(a, "name") ?? "", path });
    });
    if (!sheets.length) throw new InputError(CANNOT);
    const shared = sharedText(await open(other.sharedStrings)),
      dates = dateStyles(await open(other.styles));
    let best: ({ name: string } & Sheet) | undefined,
      filled = 0;
    for (const s of sheets) {
      const sheet = sheetRows(await open(s.path), shared, dates, since1904);
      if (sheet.rows.length) filled++;
      if (!best || sheet.rows.length > best.rows.length) best = { name: s.name, ...sheet };
    }
    const table = tableOf(best!.rows, ",");
    // One such cell can be a title or a total. Some programs write 0 where they have no result.
    const unsolved = best!.formulas.flatMap((f, c) =>
      f.empty > 1 || (later && f.zero > 1 && f.zero === f.all) ? [table.headers[c]!] : [],
    );
    if (unsolved.length) table.unsolved = unsolved;
    if (filled > 1)
      table.warnings.unshift(
        `This workbook has ${filled} sheets with something in them. Only "${best!.name}" was read, because it has the most rows.`,
      );
    return table;
  } catch (e) {
    if (e instanceof InputError) throw e;
    throw new InputError(CANNOT);
  }
}
