import { readFileSync } from "node:fs";
import { rng } from "../src/core/math.js";
export const demo = (name: string) => readFileSync(new URL(`../demo/${name}.csv`, import.meta.url), "utf8");
export function normals(seed: number): () => number {
  const r = rng(seed);
  return () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
}
