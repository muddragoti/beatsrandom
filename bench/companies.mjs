// Several contacts from one company are not separate proof. How often does a useless score get a confident answer, and how often
// does the 95% range hold the truth, when colleagues share most of their score and all of their outcome? Leads are invented.
// Needs `npm run build:lib`. Takes about two minutes. Give a smaller number of files for a quick look. Ends with an error when
// the results are further from 5% and 95% than luck and a small shortfall explain.
import { analyze, auc, parseCsv } from "../dist/core/index.js";
import { side } from "../dist/core/verdict.js";

const rng = (a) => () => {
  a = (a + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const normal = (r) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
const points = (z) => Math.max(1, Math.min(99, Math.round(50 + 14 * z)));
const FILES = Number(process.argv[2] ?? 1000),
  LEADS = 1000;
const sure = (r) => side(r.verdict) !== "neither";

console.log("Colleagues  Useless score, confident answer          Useful score (69), range holds the truth");
console.log("            grouped      as if strangers             grouped      as if strangers");
for (const k of [1, 3, 5]) {
  let grouped = 0,
    alone = 0,
    held = 0,
    heldAlone = 0;
  // Two leads with scores that differ by 0.7 standard deviations on average: the truth is the normal share below 0.7/√2.
  const truth = 0.68969;
  for (let f = 0; f < FILES; f++) {
    const r = rng(1000 * k + f),
      rows = [],
      s = [],
      w = [],
      c = [];
    for (let i = 0; i < Math.round(LEADS / k); i++) {
      const won = r() < 0.25,
        own = normal(r);
      for (let j = 0; j < k; j++) {
        const z = Math.sqrt(0.8) * own + Math.sqrt(0.2) * normal(r);
        rows.push(`Firm ${i},${points(z)},${won ? "Won" : "Lost"}`);
        s.push(z + (won ? 0.7 : 0));
        w.push(Number(won));
        c.push(i);
      }
    }
    const read = (head) =>
      analyze(parseCsv(`${head},Lead Score,Outcome\n${rows.join("\n")}`), { resamples: 5 });
    if (sure(read("Company"))) grouped++;
    if (sure(read("Notes"))) alone++;
    const inside = (x) => x.low <= truth && truth <= x.high;
    if (inside(auc(s, w, c))) held++;
    if (inside(auc(s, w))) heldAlone++;
  }
  const luck = 3 * Math.sqrt((0.05 * 0.95) / FILES);
  if (grouped / FILES > 0.06 + luck || held / FILES < 0.94 - luck) process.exitCode = 1;
  const pct = (n) => `${((100 * n) / FILES).toFixed(1)}%`.padEnd(13);
  console.log(`${String(k).padEnd(12)}${pct(grouped)}${pct(alone).padEnd(28)}${pct(held)}${pct(heldAlone)}`);
}
