import type { Band, CalibrationBin, CapacityPoint } from "./types.js";
import type { Groups } from "./auc.js";
import { quantile, rng, wilson } from "./math.js";

/** Leads sharing a score, best score first. */
interface Tie {
  score: number;
  wins: number;
  losses: number;
}

function ties(score: ArrayLike<number>, won: ArrayLike<number>): { groups: Tie[]; member: Uint32Array } {
  const n = score.length;
  const order = Uint32Array.from({ length: n }, (_, i) => i).sort((a, b) => score[b]! - score[a]!);
  const groups: Tie[] = [];
  const member = new Uint32Array(n);
  for (const i of order) {
    let g = groups[groups.length - 1];
    if (!g || g.score !== score[i]!) {
      g = { score: score[i]!, wins: 0, losses: 0 };
      groups.push(g);
    }
    if (won[i]) g.wins++;
    else g.losses++;
    member[i] = groups.length - 1;
  }
  return { groups, member };
}

/**
 * Expected wins among the first `k` leads for each k in `at` (ascending).
 * Inside a tie the score gives no order, so wins are spread evenly across it.
 */
function winsAt(wins: ArrayLike<number>, sizes: ArrayLike<number>, at: number[]): number[] {
  const out: number[] = [];
  let g = 0,
    seen = 0,
    found = 0;
  for (const k of at) {
    while (g < sizes.length && seen + sizes[g]! <= k) {
      seen += sizes[g]!;
      found += wins[g]!;
      g++;
    }
    const size = g < sizes.length ? sizes[g]! : 0;
    out.push(size > 0 ? found + (wins[g]! * (k - seen)) / size : found);
  }
  return out;
}

const STEPS = 50;

/**
 * Wins found when working the best-scored share of leads, with a bootstrap 95% range. Wins and losses are drawn apart, so that
 * their number stays the same. Where leads belong to companies, whole companies are drawn instead.
 */
export function capacityCurve(
  score: ArrayLike<number>,
  won: ArrayLike<number>,
  seed?: number,
  resamples?: number,
  company: Groups | null = null,
): CapacityPoint[] {
  const n = score.length;
  const { groups, member } = ties(score, won);
  const at = Array.from({ length: STEPS + 1 }, (_, i) => (n * i) / STEPS);
  const w = groups.map((g) => g.wins);
  const base = winsAt(
    w,
    groups.map((g) => g.wins + g.losses),
    at,
  );
  const total = w.reduce((a, b) => a + b, 0);

  const winGroup: number[] = [],
    lossGroup: number[] = [];
  for (let i = 0; i < n; i++) (won[i] ? winGroup : lossGroup).push(member[i]!);
  const B = resamples ?? (n > 50_000 ? 300 : 1000);
  const next = rng(seed);
  const draws = at.map(() => new Float64Array(B));
  const rw = new Float64Array(groups.length),
    rs = new Float64Array(groups.length);
  const colleagues = new Map<number, number[]>();
  if (company)
    for (let i = 0; i < n; i++) {
      const c = colleagues.get(company[i]!);
      if (c) c.push(i);
      else colleagues.set(company[i]!, [i]);
    }
  const each = [...colleagues.values()];
  for (let b = 0; b < B; b++) {
    rw.fill(0);
    rs.fill(0);
    if (company) {
      let size = 0,
        wins = 0;
      for (let k = 0; k < each.length; k++)
        for (const i of each[(next() * each.length) | 0]!) {
          const g = member[i]!;
          rs[g]!++;
          size++;
          if (won[i]) {
            rw[g]!++;
            wins++;
          }
        }
      winsAt(
        rw,
        rs,
        at.map((k) => (k * size) / n),
      ).forEach((v, i) => {
        draws[i]![b] = wins ? (v * total) / wins : 0;
      });
      continue;
    }
    for (let i = 0; i < winGroup.length; i++) {
      const g = winGroup[(next() * winGroup.length) | 0]!;
      rw[g]!++;
      rs[g]!++;
    }
    for (let i = 0; i < lossGroup.length; i++) rs[lossGroup[(next() * lossGroup.length) | 0]!]!++;
    winsAt(rw, rs, at).forEach((v, i) => {
      draws[i]![b] = v;
    });
  }
  return at.map((leads, i) => {
    const d = draws[i]!.sort();
    return {
      share: i / STEPS,
      leads,
      found: base[i]!,
      low: quantile(d, 0.025),
      high: quantile(d, 0.975),
      random: (total * i) / STEPS,
    };
  });
}

/** Reads the curve at any share of leads by linear interpolation. */
export function capacityAt(curve: CapacityPoint[], share: number): CapacityPoint {
  const pos = Math.min(1, Math.max(0, share)) * (curve.length - 1);
  const a = curve[Math.floor(pos)]!,
    b = curve[Math.ceil(pos)]!,
    t = pos - Math.floor(pos);
  const mix = (k: keyof CapacityPoint) => a[k] + (b[k] - a[k]) * t;
  return {
    share: mix("share"),
    leads: mix("leads"),
    found: mix("found"),
    low: mix("low"),
    high: mix("high"),
    random: mix("random"),
  };
}

/**
 * Win rate by band, best scores first. A score with ten or fewer distinct values is shown value by value,
 * because slicing it into tenths would invent an order inside ties. `crowd` is how many leads of one company tell as much as a
 * single lead would. It widens the ranges.
 */
export function bands(
  score: ArrayLike<number>,
  won: ArrayLike<number>,
  labelOf: (s: number) => string,
  crowd = 1,
): { bands: Band[]; are: "tenths" | "values" } {
  const { groups } = ties(score, won);
  const n = score.length;
  const total = groups.reduce((a, g) => a + g.wins, 0);
  const overall = total / n;
  const make = (label: string, leads: number, wins: number): Band => {
    const rate = leads > 0 ? wins / leads : 0;
    return {
      label,
      leads,
      wins,
      rate,
      ...wilson(wins / crowd, leads / crowd),
      lift: overall > 0 ? rate / overall : 0,
    };
  };
  if (groups.length <= 10) {
    return { are: "values", bands: groups.map((g) => make(labelOf(g.score), g.wins + g.losses, g.wins)) };
  }
  const at = Array.from({ length: 11 }, (_, i) => (n * i) / 10);
  const cum = winsAt(
    groups.map((g) => g.wins),
    groups.map((g) => g.wins + g.losses),
    at,
  );
  const names = [
    "Top 10%",
    "10 to 20%",
    "20 to 30%",
    "30 to 40%",
    "40 to 50%",
    "50 to 60%",
    "60 to 70%",
    "70 to 80%",
    "80 to 90%",
    "Bottom 10%",
  ];
  return { are: "tenths", bands: names.map((label, i) => make(label, n / 10, cum[i + 1]! - cum[i]!)) };
}

/** Predicted against actual win rate in ten equal groups. Only meaningful when the score claims to be a probability. */
export function calibration(prob: ArrayLike<number>, won: ArrayLike<number>, crowd = 1): CalibrationBin[] {
  const order = Array.from({ length: prob.length }, (_, i) => i).sort((a, b) => prob[a]! - prob[b]!);
  const out: CalibrationBin[] = [];
  const size = order.length / 10;
  let start = 0;
  while (start < order.length) {
    let stop = Math.min(order.length, Math.max(start + 1, Math.round(start + size)));
    while (stop < order.length && prob[order[stop]!]! === prob[order[stop - 1]!]!) stop++;
    if (order.length - stop < size / 2) stop = order.length;
    let p = 0,
      w = 0;
    for (let i = start; i < stop; i++) {
      p += prob[order[i]!]!;
      w += won[order[i]!] ? 1 : 0;
    }
    const leads = stop - start;
    out.push({ predicted: p / leads, observed: w / leads, leads, ...wilson(w / crowd, leads / crowd) });
    start = stop;
  }
  return out;
}
