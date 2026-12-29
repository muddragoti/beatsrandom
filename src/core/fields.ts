import { dateShare, isBlank, numberFormat, parseNumber } from "./values.js";
import { quantile } from "./math.js";

export interface Field {
  name: string;
  raw: string[];
  kind: "number" | "category" | "date" | "identifier";
  numbers: Float64Array | null;
}

export const ID_NAME =
  /(^|[ _])(id|uuid|guid|email|e-mail|phone|mobile|url|website|domain|name|first name|last name|company|address|notes?|description)$/i;

export function readField(name: string, raw: string[], delimiter = ","): Field {
  const filled: string[] = [];
  for (const v of raw) if (!isBlank(v)) filled.push(v);
  const sample =
    filled.length > 3000 ? filled.filter((_, i) => i % Math.ceil(filled.length / 3000) === 0) : filled;
  const label = name.replace(/([a-z])([A-Z])/g, "$1 $2");
  if (sample.length === 0) return { name, raw, kind: "category", numbers: null };
  const ok = (f: (v: string) => boolean) => sample.filter(f).length / sample.length;
  if (dateShare(sample) > 0.9) return { name, raw, kind: "date", numbers: null };
  const unique = new Set(sample.map((v) => v.trim().toLowerCase())).size;
  const { decimalComma } = numberFormat(sample, delimiter);
  if (ok((v) => !Number.isNaN(parseNumber(v, decimalComma))) > 0.9) {
    if (ID_NAME.test(label)) return { name, raw, kind: "identifier", numbers: null };
    if (unique > 6)
      return {
        name,
        raw,
        kind: "number",
        numbers: Float64Array.from(raw, (v) => (isBlank(v) ? NaN : parseNumber(v, decimalComma))),
      };
    return { name, raw, kind: "category", numbers: null };
  }
  if (unique > 100 || (unique > 20 && unique / sample.length > 0.5) || (ID_NAME.test(label) && unique > 30))
    return { name, raw, kind: "identifier", numbers: null };
  return { name, raw, kind: "category", numbers: null };
}

const fmt = (x: number) =>
  Number.isInteger(x)
    ? x.toLocaleString("en-US")
    : Number(x.toPrecision(3)).toLocaleString("en-US", { maximumFractionDigits: 4 });

/** Sorts a field's values into a handful of levels, learned from the training rows only. */
export interface Binner {
  labels: string[];
  level(row: number): number;
}

export function fitBins(f: Field, train: ArrayLike<number>, parts = 5): Binner {
  if (f.kind === "number") {
    const x = f.numbers!;
    const v: number[] = [];
    for (let i = 0; i < train.length; i++) {
      const n = x[train[i]!]!;
      if (!Number.isNaN(n)) v.push(n);
    }
    v.sort((a, b) => a - b);
    const cuts: number[] = [];
    for (let q = 1; q < parts; q++) {
      const c = quantile(v, q / parts);
      if (c > (cuts[cuts.length - 1] ?? v[0] ?? -Infinity)) cuts.push(c);
    }
    const labels =
      cuts.length === 0
        ? ["any value"]
        : [
            `below ${fmt(cuts[0]!)}`,
            ...cuts.slice(1).map((c, i) => `${fmt(cuts[i]!)} to ${fmt(c)}`),
            `${fmt(cuts[cuts.length - 1]!)} or more`,
          ];
    return {
      labels: [...labels, "blank"],
      level(row) {
        const n = x[row]!;
        if (Number.isNaN(n)) return labels.length;
        let k = 0;
        while (k < cuts.length && n >= cuts[k]!) k++;
        return k;
      },
    };
  }
  const key = (row: number) => {
    const v = f.raw[row] ?? "";
    return isBlank(v) ? "" : v.trim().toLowerCase();
  };
  const counts = new Map<string, { n: number; label: string }>();
  for (let i = 0; i < train.length; i++) {
    const k = key(train[i]!);
    if (k === "") continue;
    const c = counts.get(k);
    if (c) c.n++;
    else counts.set(k, { n: 1, label: f.raw[train[i]!]!.trim() });
  }
  // A level needs enough leads behind it: 20, fewer in a small file, 1% in a large one.
  const min = Math.max(Math.min(20, Math.max(5, train.length * 0.1)), train.length * 0.01);
  const kept = [...counts]
    .filter(([, c]) => c.n >= min)
    .sort((a, b) => b[1].n - a[1].n)
    .slice(0, 12);
  const index = new Map(kept.map(([k], i) => [k, i]));
  const labels = [...kept.map(([, c]) => c.label), "anything else", "blank"];
  return {
    labels,
    level(row) {
      const k = key(row);
      return k === "" ? kept.length + 1 : (index.get(k) ?? kept.length);
    },
  };
}

/** Weight of evidence per level: how much more common the level is among wins, on a log scale, shrunk towards zero. */
export function evidence(b: Binner, rows: ArrayLike<number>, won: ArrayLike<number>): number[] {
  const w = new Float64Array(b.labels.length),
    l = new Float64Array(b.labels.length);
  let W = 0,
    L = 0;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!,
      k = b.level(r);
    if (won[r]) {
      w[k]!++;
      W++;
    } else {
      l[k]!++;
      L++;
    }
  }
  const a = 10; // pseudo-leads: a level needs real numbers behind it before it moves far from zero
  return b.labels.map((_, k) => {
    const share = (w[k]! + l[k]!) / Math.max(1, W + L);
    if (w[k]! + l[k]! === 0) return 0;
    return Math.log((w[k]! + a * share) / (W + a) / ((l[k]! + a * share) / (L + a)));
  });
}
