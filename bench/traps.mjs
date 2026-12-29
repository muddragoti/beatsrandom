// How often files that mislead get past the checks, and how often those checks cry wolf.
// npm run bench:traps, about 3 minutes
import { analyze, parseCsv } from "../dist/core/index.js";
import { rng } from "../dist/core/math.js";

const TODAY = Date.UTC(2026, 11, 29),
  DAY = 86_400_000,
  day = (t) => new Date(t).toISOString().slice(0, 10);

/** `node bench/traps.mjs 0.1` takes a tenth of the files. */
const PART = Number(process.argv[2] ?? 1);
/** `right` is the pattern of titles that are right, and `share` how many of them there should be at least. */
function run(name, all, make, right, share) {
  const files = Math.ceil(all * PART),
    seen = {};
  for (let s = 0; s < files; s++) {
    const r = rng(s * 7919 + 13),
      z = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r()),
      { verdict } = analyze(parseCsv(make(r, z)), { today: TODAY, resamples: 5 });
    seen[verdict.title] = (seen[verdict.title] ?? 0) + 1;
  }
  console.log(`\n${name}, ${files} files`);
  for (const [k, n] of Object.entries(seen).sort((a, b) => b[1] - a[1]))
    console.log(`  ${String(n).padStart(4)}  ${k}`);
  const good = Object.entries(seen).reduce((a, [k, n]) => a + (right.test(k) ? n : 0), 0);
  if (good < share * files) {
    console.error(`  Only ${good} are right.`);
    process.exitCode = 1;
  }
}

/** Won leads score `edge` standard deviations higher until a share `until` of the leads is through. */
const overTime = (leads, edge, until, rate) => (r, z) => {
  let o = "Lead ID,Lead Score,Outcome,Created Date,Close Date\n";
  for (let i = 0; i < leads; i++) {
    const won = r() < rate,
      made = Date.UTC(2025, 0, 6) + Math.floor((i / leads) * 600) * DAY,
      score = 50 + 15 * (z() + (won && i < leads * until ? edge : 0));
    o += `${i},${Math.round(score)},${won ? "Won" : "Lost"},${day(made)},${day(made + Math.floor(3 + 27 * r()) * DAY)}\n`;
  }
  return o;
};
/** Colleagues are won or lost together and score alike. The score knows nothing. */
const companies = (firms, each) => (r, z) => {
  let o = "Contact,Lead Score,Outcome,Company\n";
  for (let c = 0; c < firms; c++) {
    const own = z(),
      won = r() < 0.35;
    for (let k = 0; k < each; k++)
      o += `P${c}-${k},${Math.round(50 + 15 * (0.9 * own + 0.44 * z()))},${won ? "Won" : "Lost"},Corp ${c}\n`;
  }
  return o;
};
/** One lead in 50 scores 80 or more and wins half the time. The others win one time in ten, whatever their score. */
const top = (r) => {
  let o = "Lead ID,Lead Score,Outcome\n";
  for (let i = 0; i < 3000; i++) {
    const best = r() < 0.02;
    o += `${i},${best ? 80 + Math.floor(r() * 20) : Math.floor(r() * 60)},${r() < (best ? 0.5 : 0.1) ? "Won" : "Lost"}\n`;
  }
  return o;
};

const CHANGED = /^The score changed/,
  NOT_YES = /^(?!Yes|Only just|Suspiciously good)/;
for (const until of [0.6, 0.75, 0.85])
  run(
    `A useful score that died after ${until * 100}% of 2,400 leads`,
    100,
    overTime(2400, 0.9, until, 0.25),
    CHANGED,
    0.95,
  );
for (const [leads, edge] of [
  [1500, 0.6],
  [600, 0.9],
  [1500, 0],
  [4000, 0],
  [3000, 0.2],
])
  run(
    `A score that never changed, ${edge ? `edge ${edge}` : "useless"}, ${leads} leads`,
    300,
    overTime(leads, edge, 1, 0.2),
    /^(?!The score changed)/,
    0.95,
  );
run("A useless score, 25 companies with 14 contacts each", 200, companies(25, 14), NOT_YES, 0.95);
run("A useless score, 35 companies with 10 contacts each", 200, companies(35, 10), NOT_YES, 0.9);
run("A coin flip, except for the best-scored 2%", 200, top, /at the very top/, 0.95);
