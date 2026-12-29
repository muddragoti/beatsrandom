import type { Leak } from "./types.js";
import { placements } from "./auc.js";
import { evidence, fitBins, type Field } from "./fields.js";
import { isBlank, readDates } from "./values.js";

/** Thresholds are judgement calls, documented in docs/statistics.md. */
export const LEAK_POWER = 0.9;
export const CHECK_POWER = 0.8;

const flip = (a: number) => Math.max(a, 1 - a);
const pc = (x: number) => `${Math.round(x * 100)}%`;

/**
 * How well one column alone separates wins from losses. Two-fold: each half is graded with weights learned
 * from the other half, so a column cannot look good by memorising.
 */
export function columnPower(f: Field, won: ArrayLike<number>): number {
  const n = won.length;
  let best = 0.5;
  if (f.kind === "number") {
    const s: number[] = [],
      w: number[] = [];
    for (let i = 0; i < n; i++)
      if (!Number.isNaN(f.numbers![i]!)) {
        s.push(f.numbers![i]!);
        w.push(won[i]!);
      }
    const a = placements(s, w).auc;
    if (s.length >= n / 2 && !Number.isNaN(a)) best = flip(a);
  }
  const halves = [[] as number[], [] as number[]];
  let wi = 0,
    li = 0;
  for (let i = 0; i < n; i++) halves[(won[i] ? wi++ : li++) % 2]!.push(i);
  const s = new Float64Array(n);
  for (const k of [0, 1]) {
    const b = fitBins(f, halves[k]!, 10);
    const e = evidence(b, halves[k]!, won);
    for (const r of halves[1 - k]!) s[r] = e[b.level(r)]!;
  }
  return Math.max(best, placements(s, won).auc);
}

/** Finds columns that could only be known after the deal was decided. */
export function findLeaks(
  fields: Field[],
  won: Uint8Array,
  outcomeDate: Float64Array | null,
  restates: ReadonlySet<string> = new Set(),
): Leak[] {
  const n = won.length;
  let wins = 0;
  for (let i = 0; i < n; i++) wins += won[i]!;
  const losses = n - wins;
  const out: Leak[] = [];
  for (const f of fields) {
    let fw = 0,
      fl = 0;
    for (let i = 0; i < n; i++)
      if (!isBlank(f.raw[i]!)) {
        if (won[i]) fw++;
        else fl++;
      }
    const w = fw / wins,
      l = fl / losses;
    const fillPower = 0.5 + Math.abs(w - l) / 2;
    if (Math.max(w, l) >= 0.9 && Math.min(w, l) <= 0.1) {
      const side = w > l ? "won" : "lost";
      out.push({
        column: f.name,
        level: "leak",
        power: fillPower,
        reason: `Filled in for ${pc(Math.max(w, l))} of ${side} leads and ${Math.min(w, l) === 0 ? "none" : `only ${pc(Math.min(w, l))}`} of the others. It looks like something recorded once the lead was ${side}.`,
      });
      continue;
    }
    if (f.kind === "date" && outcomeDate) {
      const d = readDates(f.raw).values;
      let both = 0,
        after = 0;
      for (let i = 0; i < n; i++)
        if (won[i] && !Number.isNaN(d[i]!) && !Number.isNaN(outcomeDate[i]!)) {
          both++;
          if (d[i]! > outcomeDate[i]!) after++;
        }
      if (both >= 20 && after / both >= 0.5) {
        out.push({
          column: f.name,
          level: "leak",
          power: fillPower,
          reason: `Dated after the win for ${pc(after / both)} of won leads, so it was not known when the lead arrived.`,
        });
        continue;
      }
    }
    if (Math.abs(w - l) >= 0.5) {
      out.push({
        column: f.name,
        level: "check",
        power: fillPower,
        reason: `Filled in for ${pc(w)} of won leads but ${pc(l)} of lost ones. Check whether someone fills it in along the way.`,
      });
      continue;
    }
    if (f.kind !== "number" && f.kind !== "category") continue;
    const power = columnPower(f, won);
    if (power >= CHECK_POWER) {
      out.push({
        column: f.name,
        level: power >= LEAK_POWER ? "leak" : "check",
        power,
        reason: `On its own it picks the winner ${Math.round(power * 100)} times in 100. Few things known on day one do that. Check when it is recorded.`,
      });
    }
  }
  const order = { leak: 0, check: 1, same: 2 };
  return out
    .map((l): Leak =>
      l.level === "leak" && restates.has(l.column)
        ? {
            ...l,
            level: "same",
            reason:
              "It says how the lead ended, like the outcome does. That is expected, and it was not used. A score must not use it either.",
          }
        : l,
    )
    .sort((a, b) => order[a.level] - order[b.level] || b.power - a.power);
}
