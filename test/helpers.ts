import { readFileSync } from "node:fs";
import { rng } from "../src/core/math.js";
export const demo = (name: string) => readFileSync(new URL(`../demo/${name}.csv`, import.meta.url), "utf8");
export function normals(seed: number): () => number {
  const r = rng(seed);
  return () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
}
export type Row = (string | number)[];
/** Joins rows into a file, quoting any cell that holds the delimiter. */
export const file = (rows: Row[], delimiter = ","): string =>
  rows.map((r) => r.map((c) => (String(c).includes(delimiter) ? `"${c}"` : c)).join(delimiter)).join("\n");
