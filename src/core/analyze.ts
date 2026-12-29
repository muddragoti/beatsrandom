import type { AucResult, CalibrationBin, Cohort, Mapping, Maturity, Report, Segment, Table } from "./types.js";
import { auc, compareIndependent } from "./auc.js";
import { challenge } from "./challenger.js";
import { columnValues, detectMapping } from "./columns.js";
import { InputError } from "./csv.js";
import { readField } from "./fields.js";
import { findLeaks } from "./leaks.js";
import { bands, calibration, capacityCurve } from "./lift.js";
import { holm, quantile } from "./math.js";
import { DAY, isBlank, readDates, readScores } from "./values.js";
import { MIN_LOSSES, MIN_WINS, verdict } from "./verdict.js";

export interface Options { mapping?: Partial<Mapping>; seed?: number; resamples?: number }

const SMALL = 10;
const NOT_PREDICTORS = /(^|[ _])(owner|rep|assigned|assignee)([ _]|$)/i;

export function analyze(table: Table, options: Options = {}): Report {
  const map: Mapping = { ...detectMapping(table), ...options.mapping };
  const list = table.headers.join(", ");
  if (map.score < 0) throw new InputError(`No score column was found. Columns in this file: ${list}. Choose the one that holds your lead score.`);
  if (map.outcome < 0) throw new InputError(`No outcome column was found. Columns in this file: ${list}. Choose the one that says whether each lead was won.`);
  if (map.score === map.outcome) throw new InputError("The score and the outcome cannot be the same column.");
  if (!map.filledMeansWon && map.won.length === 0) throw new InputError(`Nothing in "${table.headers[map.outcome]}" is marked as a win. Choose which values mean won.`);
  if (!map.filledMeansWon && map.lost.length === 0) throw new InputError(`Nothing in "${table.headers[map.outcome]}" is marked as a loss. Choose which values mean lost.`);

  const warnings = [...table.warnings];
  const scoreRaw = columnValues(table, map.score);
  const scores = readScores(scoreRaw, table.delimiter);
  const wonSet = new Set(map.won.map((v) => v.toLowerCase())), lostSet = new Set(map.lost.map((v) => v.toLowerCase()));
  const keep: number[] = [], outcome: number[] = [];
  let open = 0, noScore = 0, badScore = 0;
  table.rows.forEach((row, i) => {
    const cell = row[map.outcome] ?? "", blank = isBlank(cell);
    let o: number;
    if (map.filledMeansWon) o = blank ? 0 : 1;
    else { const k = blank ? "" : cell.trim().toLowerCase(); o = wonSet.has(k) ? 1 : lostSet.has(k) ? 0 : -1; }
    if (o < 0) { open++; return; }
    if (Number.isNaN(scores.values[i]!)) { if (isBlank(scoreRaw[i]!)) noScore++; else badScore++; return; }
    keep.push(i); outcome.push(o);
  });
  const excluded = [
    { reason: "still open, or an outcome you did not count", count: open },
    { reason: "no score", count: noScore },
    { reason: "score could not be read", count: badScore },
  ].filter((e) => e.count > 0);
  if (noScore > table.rows.length * 0.1) {
    let w = 0, t = 0;
    table.rows.forEach((row, i) => {
      if (!isBlank(scoreRaw[i]!)) return;
      const k = (row[map.outcome] ?? "").trim().toLowerCase();
      if (map.filledMeansWon ? !isBlank(k) : wonSet.has(k)) w++;
      t++;
    });
    warnings.push(`${noScore.toLocaleString("en-US")} finished leads had no score, including ${w.toLocaleString("en-US")} of ${t.toLocaleString("en-US")} that were won. They are not in the result, so it describes scored leads only.`);
  }

  const n = keep.length;
  const score = Float64Array.from(keep, (i) => scores.values[i]!);
  const won = Uint8Array.from(outcome);
  const wins = outcome.reduce((a, b) => a + b, 0), losses = n - wins;
  const distinctScores = new Set(score).size;
  const enough = wins >= MIN_WINS && losses >= MIN_LOSSES;
  const result = wins > 0 && losses > 0 ? auc(score, won) : null;
  if (distinctScores === 1) warnings.push("Every lead has the same score, so it cannot rank anything.");

  const dates = (col: number): Float64Array | null => {
    if (col < 0) return null;
    const d = readDates(keep.map((i) => table.rows[i]![col] ?? ""));
    if (d.ambiguous) warnings.push(`Dates in "${table.headers[col]}" could be day-first or month-first. They were read as month-first.`);
    return d.readable > 0 ? d.values : null;
  };
  const created = dates(map.created), closed = dates(map.outcomeDate);

  const labels = new Map<number, string>();
  keep.forEach((i) => { const s = scores.values[i]!; if (!labels.has(s)) labels.set(s, scoreRaw[i]!.trim()); });
  const band = n > 0 ? bands(score, won, (s) => (scores.kind === "number" ? `Score ${labels.get(s)}` : labels.get(s) ?? String(s))) : { bands: [], are: "values" as const };

  const used = new Set([map.score, map.outcome, map.created, map.outcomeDate]);
  const fields = enough ? table.headers.map((h, i) => ({ h, i })).filter((c) => !used.has(c.i)).map((c) => readField(c.h, keep.map((i) => table.rows[i]![c.i] ?? ""))) : [];
  const leaks = enough ? findLeaks(fields, won, closed) : [];
  const leaky = new Set(leaks.map((l) => l.column));
  const usable = fields.filter((f) => (f.kind === "number" || f.kind === "category") && !leaky.has(f.name) && !NOT_PREDICTORS.test(f.name));
  const challenger = enough ? challenge(usable, score, won, created, options.seed) : "There are not enough results yet.";
  const { cohorts, trend, maturity } = overTime(score, won, created, closed);

  return {
    version: 1, rowsRead: table.rows.length, leads: n, wins, losses, excluded, scoreKind: scores.kind, distinctScores, result,
    verdict: verdict(result, wins, losses),
    bands: band.bands, bandsAre: band.are,
    capacity: result ? capacityCurve(score, won, options.seed, options.resamples) : [],
    calibration: enough ? maybeCalibrate(score, won, scores.kind, table.headers[map.score]!) : null,
    cohorts, cohortTrend: trend, maturity, weeks: weeksIn(created),
    segments: map.segment >= 0 && enough ? bySegment(score, won, keep.map((i) => table.rows[i]![map.segment] ?? "")) : [],
    leaks,
    challenger: typeof challenger === "string" ? null : challenger,
    challengerSkipped: typeof challenger === "string" ? challenger : null,
    warnings,
  };
}

function maybeCalibrate(score: Float64Array, won: Uint8Array, kind: string, header: string): CalibrationBin[] | null {
  let min = Infinity, max = -Infinity, whole = true;
  for (const s of score) { min = Math.min(min, s); max = Math.max(max, s); if (!Number.isInteger(s)) whole = false; }
  const named = /prob|likel|propens|chance|percent|%/i.test(header);
  if (min < 0) return null;
  if (max <= 1 && !whole) return calibration(score, won);
  if (max <= 100 && max > 1 && (kind === "percent" || named)) return calibration(score.map((s) => s / 100), won);
  return null;
}

function weeksIn(created: Float64Array | null): number | null {
  if (!created) return null;
  let a = Infinity, b = -Infinity;
  for (const t of created) if (!Number.isNaN(t)) { a = Math.min(a, t); b = Math.max(b, t); }
  const weeks = (b - a) / DAY / 7;
  return weeks >= 2 ? weeks : null;
}

const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function subset(score: Float64Array, won: Uint8Array, rows: number[], min = SMALL): { wins: number; result: AucResult | null } {
  const w = Uint8Array.from(rows, (r) => won[r]!);
  const wins = w.reduce((a, b) => a + b, 0);
  return { wins, result: wins >= min && rows.length - wins >= min ? auc(Float64Array.from(rows, (r) => score[r]!), w) : null };
}

function overTime(score: Float64Array, won: Uint8Array, created: Float64Array | null, closed: Float64Array | null): { cohorts: Cohort[]; trend: Report["cohortTrend"]; maturity: Maturity | null } {
  if (!created) return { cohorts: [], trend: null, maturity: null };
  const rows = Array.from({ length: score.length }, (_, i) => i).filter((i) => !Number.isNaN(created[i]!)).sort((a, b) => created[a]! - created[b]!);
  if (rows.length < 20) return { cohorts: [], trend: null, maturity: null };

  // How long wins take. Leads younger than that have not had a fair chance to be won.
  let cutoff = Infinity;
  let maturity: Maturity | null = null;
  if (closed) {
    const days = rows.filter((i) => won[i] && closed[i]! >= created[i]!).map((i) => (closed[i]! - created[i]!) / DAY).sort((a, b) => a - b);
    if (days.length >= 20) {
      let last = -Infinity;
      for (const i of rows) last = Math.max(last, created[i]!, Number.isNaN(closed[i]!) ? -Infinity : closed[i]!);
      const p90 = quantile(days, 0.9);
      cutoff = last - p90 * DAY;
      const old = rows.filter((i) => created[i]! <= cutoff);
      maturity = { medianDays: quantile(days, 0.5), p90Days: p90, immatureLeads: rows.length - old.length, matured: subset(score, won, old, 30).result };
    }
  }

  const first = new Date(created[rows[0]!]!), final = new Date(created[rows[rows.length - 1]!]!);
  const months = (final.getUTCFullYear() - first.getUTCFullYear()) * 12 + final.getUTCMonth() - first.getUTCMonth() + 1;
  const step = months <= 14 ? 1 : months <= 42 ? 3 : 12;
  const groups = new Map<number, number[]>();
  for (const i of rows) {
    const d = new Date(created[i]!);
    const k = Math.floor((d.getUTCFullYear() * 12 + d.getUTCMonth()) / step);
    const g = groups.get(k);
    if (g) g.push(i); else groups.set(k, [i]);
  }
  const cohorts = groups.size < 2 ? [] : [...groups].map(([k, g]): Cohort => {
    const y = Math.floor((k * step) / 12), m = (k * step) % 12;
    const label = step === 1 ? `${MONTH[m]} ${y}` : step === 3 ? `Q${m / 3 + 1} ${y}` : String(y);
    return { label, leads: g.length, ...subset(score, won, g), immature: Date.UTC(y, m + step, 1) > cutoff };
  });

  const settled = rows.filter((i) => created[i]! <= cutoff);
  const half = Math.floor(settled.length / 2);
  const early = subset(score, won, settled.slice(0, half), 20).result, late = subset(score, won, settled.slice(half), 20).result;
  return { cohorts, maturity, trend: early && late ? { early, late, pValue: compareIndependent(early, late) } : null };
}

function bySegment(score: Float64Array, won: Uint8Array, raw: string[]): Segment[] {
  const groups = new Map<string, { name: string; rows: number[] }>();
  raw.forEach((v, i) => {
    const name = isBlank(v) ? "Blank" : v.trim(), k = name.toLowerCase();
    const g = groups.get(k);
    if (g) g.rows.push(i); else groups.set(k, { name, rows: [i] });
  });
  if (groups.size < 2) return [];
  const top = [...groups.values()].sort((a, b) => b.rows.length - a.rows.length).slice(0, 12);
  const tested = top.map((g) => {
    const own = subset(score, won, g.rows), inside = new Set(g.rows);
    const rest: number[] = [];
    for (let i = 0; i < score.length; i++) if (!inside.has(i)) rest.push(i);
    const other = subset(score, won, rest).result;
    return { g, own, p: own.result && other ? compareIndependent(own.result, other) : null };
  });
  const have = tested.filter((t) => t.p !== null);
  const adjusted = new Map(holm(have.map((t) => t.p!)).map((p, i) => [have[i]!, p]));
  return tested.map((t) => {
    const p = adjusted.get(t) ?? null;
    return { name: t.g.name, leads: t.g.rows.length, wins: t.own.wins, result: t.own.result, adjustedP: p, flagged: p !== null && p < 0.05 };
  });
}
