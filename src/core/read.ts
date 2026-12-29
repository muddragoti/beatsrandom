import { decode, InputError, parseCsv } from "./csv.js";
import type { Table } from "./types.js";
import { readWorkbook } from "./xlsx.js";

const startsWith = (bytes: Uint8Array, ...start: number[]) => start.every((b, i) => bytes[i] === b);

/** A table from the bytes of a file: text with commas or the like between the cells, or an Excel workbook. */
export async function readTable(bytes: Uint8Array): Promise<Table> {
  if (startsWith(bytes, 0x50, 0x4b, 3, 4)) return readWorkbook(bytes);
  if (startsWith(bytes, 0xd0, 0xcf, 0x11, 0xe0))
    throw new InputError(
      "This is an old Excel file (.xls) or one with a password. Open it, save it as .xlsx without a password or as a CSV, and try again.",
    );
  return parseCsv(decode(bytes));
}
