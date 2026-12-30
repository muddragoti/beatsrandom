import type { AucResult, Cohort, Report } from "./types.js";
import { auc, aucWithinOthers, compareIndependent, type Groups } from "./auc.js";
import { holm } from "./math.js";
import { DAY, isBlank } from "./values.js";
import { firmsIn, tooFewFirms } from "./verdict.js";

const SMALL = 10;
/** Groups listed whatever their size, and the most that are ever compared. */
const LISTED = 12,
  COMPARED = 50;

export function weeksIn(created: Float64Array | null): number | null {
  if (!created) return null;
  let a = Infinity,
    b = -Infinity;
  for (const t of created)
    if (!Number.isNaN(t)) {
      a = Math.min(a, t);
      b = Math.max(b, t);
    }
  const weeks = (b - a) / DAY / 7;
  return weeks >= 2 ? weeks : null;
}

const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function subset(
  score: Float64Array,
  won: Uint8Array,
  rows: number[],
  company: Groups | null,
  min = SMALL,
): { wins: number; result: AucResult | null } {
  const w = Uint8Array.from(rows, (r) => won[r]!);
  const wins = w.reduce((a, b) => a + b, 0);
  return {
    wins,
    result:
      wins >= min && rows.length - wins >= min
        ? auc(
            Float64Array.from(rows, (r) => score[r]!),
            w,
            company && rows.map((r) => company[r]!),
          )
        : null,
  };
}

/** One part of the leads, to be compared with another. It needs enough companies of its own, like the whole file does. */
function part(
  score: Float64Array,
  won: Uint8Array,
  rows: number[],
  company: Groups | null,
): AucResult | null {
  if (company && tooFewFirms(firmsIn(rows.map((r) => company[r]!)))) return null;
  return subset(score, won, rows, company, 20).result;
}

export function overTime(
  score: Float64Array,
  won: Uint8Array,
  created: Float64Array | null,
  cutoff: number,
  company: Groups | null = null,
): { cohorts: Cohort[]; trend: Report["cohortTrend"] } {
  if (!created) return { cohorts: [], trend: null };
  const rows = Array.from({ length: score.length }, (_, i) => i)
    .filter((i) => !Number.isNaN(created[i]!))
    .sort((a, b) => created[a]! - created[b]!);
  if (rows.length < 20) return { cohorts: [], trend: null };

  const first = new Date(created[rows[0]!]!),
    final = new Date(created[rows[rows.length - 1]!]!);
  const months =
    (final.getUTCFullYear() - first.getUTCFullYear()) * 12 + final.getUTCMonth() - first.getUTCMonth() + 1;
  const step = months <= 14 ? 1 : months <= 42 ? 3 : 12;
  const groups = new Map<number, number[]>();
  for (const i of rows) {
    const d = new Date(created[i]!);
    const k = Math.floor((d.getUTCFullYear() * 12 + d.getUTCMonth()) / step);
    const g = groups.get(k);
    if (g) g.push(i);
    else groups.set(k, [i]);
  }
  const cohorts =
    groups.size < 2
      ? []
      : [...groups].map(([k, g]): Cohort => {
          const y = Math.floor((k * step) / 12),
            m = (k * step) % 12;
          const label = step === 1 ? `${MONTH[m]} ${y}` : step === 3 ? `Q${m / 3 + 1} ${y}` : String(y);
          return {
            label,
            leads: g.length,
            ...subset(score, won, g, company),
            immature: Date.UTC(y, m + step, 1) > cutoff,
          };
        });

  const settled = rows.filter((i) => created[i]! <= cutoff);
  const half = Math.floor(settled.length / 2);
  const early = part(score, won, settled.slice(0, half), company),
    late = part(score, won, settled.slice(half), company);
  return { cohorts, trend: early && late ? { early, late, pValue: compareIndependent(early, late) } : null };
}

/** Shares of the leads, oldest first, after which a score may have stopped or started working. */
const LATE = [0.6, 0.7, 0.75, 0.8, 0.85, 0.9];

/** The point in time that divides the leads into two parts most unlike each other. */
export function changePoint(
  score: Float64Array,
  won: Uint8Array,
  created: Float64Array | null,
  cutoff: number,
  company: Groups | null = null,
): { early: AucResult; late: AucResult; pValue: number; since: number; share: number } | null {
  if (!created) return null;
  const rows = [...score.keys()]
    .filter((i) => created[i]! <= cutoff)
    .sort((a, b) => created[a]! - created[b]!);
  let best: (Omit<NonNullable<ReturnType<typeof changePoint>>, "since" | "share"> & { at: number }) | null =
    null;
  for (const f of LATE) {
    const at = Math.floor(rows.length * f),
      early = part(score, won, rows.slice(0, at), company),
      late = part(score, won, rows.slice(at), company);
    if (!early || !late) continue;
    const pValue = compareIndependent(early, late);
    if (!best || pValue < best.pValue) best = { early, late, pValue, at };
  }
  if (!best) return null;
  // Leads can only be told apart by day, so what is said about them starts at the beginning of one.
  const day = Math.floor(created[rows[best.at]!]! / DAY) * DAY,
    first = rows.findIndex((i) => created[i]! >= day),
    { early, late, pValue } = best;
  return {
    early: part(score, won, rows.slice(0, first), company) ?? early,
    late: part(score, won, rows.slice(first), company) ?? late,
    pValue,
    since: day,
    share: 1 - first / rows.length,
  };
}

const named = (v: string) => (isBlank(v) ? "Blank" : v.trim()),
  key = (v: string) => named(v).toLowerCase();

export function bySegment(
  score: Float64Array,
  won: Uint8Array,
  raw: string[],
  company: Groups | null = null,
): Pick<Report, "segments" | "segmentsLeftOut"> {
  const groups = new Map<string, { name: string; rows: number[] }>();
  raw.forEach((v, i) => {
    const name = named(v),
      k = key(v);
    const g = groups.get(k);
    if (g) g.rows.push(i);
    else groups.set(k, { name, rows: [i] });
  });
  if (groups.size < 2) return { segments: [], segmentsLeftOut: 0 };
  const number = new Map([...groups.keys()].map((k, i) => [k, i])),
    index = raw.map((v) => number.get(key(v))!);
  const wins = won.reduce((a, b) => a + b, 0),
    losses = won.length - wins,
    // With two groups there is only one other, and nothing to be inside of.
    restOf = (rows: number[]) => {
      const inside = new Set(rows),
        rest = [...score.keys()].filter((i) => !inside.has(i));
      return subset(score, won, rest, company).result;
    };
  const top = [...groups.values()]
    .sort((a, b) => b.rows.length - a.rows.length)
    .slice(0, COMPARED)
    .map((g) => ({ g, own: subset(score, won, g.rows, company) }))
    .filter((x, i) => i < LISTED || x.own.result);
  // The others are judged inside their own groups too. Over all of them at once a score that knows which group wins more would
  // always look better than inside a single one.
  const others = aucWithinOthers(score, won, index, company);
  const tested = top.map(({ g, own }) => {
    const enough = own.result && wins - own.wins >= SMALL && losses - (g.rows.length - own.wins) >= SMALL,
      other = enough && (others(index[g.rows[0]!]!) ?? restOf(g.rows));
    return { g, own, p: own.result && other ? compareIndependent(own.result, other) : null };
  });
  const have = tested.filter((t) => t.p !== null),
    p = have.map((t) => t.p!);
  // Two groups are compared with each other, so both rows are one test and need no adjusting.
  const adjusted = new Map((groups.size === 2 ? p : holm(p)).map((p, i) => [have[i]!, p]));
  const segments = tested.map((t) => {
    const p = adjusted.get(t) ?? null;
    return {
      name: t.g.name,
      leads: t.g.rows.length,
      wins: t.own.wins,
      result: t.own.result,
      adjustedP: p,
      flagged: p !== null && p < 0.05,
    };
  });
  return { segments, segmentsLeftOut: groups.size - segments.length };
}
