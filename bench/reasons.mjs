// Scores that look good for the wrong reason, beside useful ones that look much like them.
// npm run bench:reasons, about 2 minutes. The leads are invented, so the right answer is known.
import { analyze, parseCsv } from "../dist/core/index.js";
import { rng } from "../dist/core/math.js";

const FILES = 200,
  LEADS = 1500,
  chance = (x) => 1 / (1 + Math.exp(-x)),
  scale = (x) => Math.max(0, Math.min(100, Math.round(50 + 25 * x))),
  REGIONS = ["North", "South", "West"];

/** Each returns [score, won, another column]. The skill of a lead runs from -1 to 1. */
const teams = (lift, rate) => (r) => {
  const g = Math.floor(3 * r()),
    skill = 2 * r() - 1 + g * lift;
  return [scale(skill), r() < rate(skill, g), REGIONS[g]];
};
const kinds = [
  ["Useful, and the regions differ too", "Region", teams(0.3, (s, g) => chance(-1.8 + 1.6 * s + 0.2 * g))],
  ["Useless inside each region", "Region", teams(0.8, (_, g) => [0.05, 0.2, 0.4][g])],
  [
    "Useful, and 3 leads in 10 honestly score 0",
    "Region",
    (r) => {
      const none = r() < 0.3,
        skill = 2 * r() - 1;
      return [none ? 0 : scale(skill), !none && r() < chance(-1 + 1.6 * skill), "North"];
    },
  ],
  [
    "Useless, and 4 in 10 lost leads were set to 0",
    "Region",
    (r) => {
      const won = r() < 0.25;
      return [!won && r() < 0.4 ? 0 : scale(2 * r() - 1), won, "North"];
    },
  ],
  [
    "Useful, calls follow nothing, a quarter not written down",
    "Number of calls",
    (r) => {
      const skill = 2 * r() - 1;
      return [scale(skill), r() < chance(-1.5 + 1.6 * skill), r() < 0.25 ? "" : 1 + Math.floor(12 * r())];
    },
  ],
  [
    "Useless, calls follow the score, a quarter not written down",
    "Number of calls",
    (r) => {
      const skill = 2 * r() - 1,
        calls = 1 + Math.floor(15 * (0.3 * (skill + 1) + 0.4 * r()));
      return [scale(skill), r() < 0.03 * calls, r() < 0.25 ? "" : calls];
    },
  ],
];

for (const [name, column, make] of kinds) {
  const seen = {};
  for (let s = 0; s < FILES; s++) {
    const r = rng(s * 7919 + 1),
      rows = [`Lead ID,Lead Score,Outcome,${column}`];
    for (let i = 0; i < LEADS; i++) {
      const [score, won, other] = make(r);
      rows.push(`L${i},${score},${won ? "Won" : "Lost"},${other}`);
    }
    const { title } = analyze(parseCsv(rows.join("\n")), { resamples: 5 }).verdict;
    seen[title] = (seen[title] ?? 0) + 1;
  }
  console.log(`\n${name}, ${FILES} files`);
  for (const [k, n] of Object.entries(seen).sort((a, b) => b[1] - a[1]))
    console.log(`  ${String(n).padStart(4)}  ${k}`);
}
