// How often does the group check raise a false alarm? Invented files in which every group behaves the same,
// so any group called "clearly different" is wrong. Needs `npm run build:lib` first.
import { analyze, parseCsv } from "../dist/core/index.js";
import { rng } from "../dist/core/math.js";

const FILES = Number(process.argv[2] ?? 1000);
const normals = (seed) => {
  const r = rng(seed);
  return () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
};
const SHIFT = { 50: 0, 65: 0.5449, 80: 1.1902, 90: 1.8124, 95: 2.3262 };
console.log(`${FILES} files per line, one win in four, 95% confidence, so 5% is the aim.\n`);
console.log("Score picks  Leads  Groups  Files with a false alarm");
let worst = 0;
for (const [leads, groups] of [
  [600, 5],
  [250, 5],
  [1200, 10],
])
  for (const [picks, shift] of Object.entries(SHIFT)) {
    let wrong = 0;
    for (let f = 0; f < FILES; f++) {
      const g = normals(f + 500),
        n = rng(f + 900);
      const rows = Array.from(
        { length: leads },
        (_, i) =>
          `${(g() + (i % 4 === 0 ? shift : 0)).toFixed(4)},${i % 4 === 0 ? "yes" : "no"},${"ABCDEFGHIJ"[Math.floor(n() * groups)]}`,
      );
      if (
        analyze(parseCsv("score,won,region\n" + rows.join("\n")), { resamples: 1 }).segments.some(
          (s) => s.flagged,
        )
      )
        wrong++;
    }
    worst = Math.max(worst, wrong / FILES);
    console.log(
      `${picks.padStart(8)}${String(leads).padStart(10)}${String(groups).padStart(8)}${((100 * wrong) / FILES).toFixed(1).padStart(12)}%`,
    );
  }
console.log(`\nWorst: ${(100 * worst).toFixed(1)}%`);
// Worse than one in twelve, luck allowed for, is not what the documentation promises.
if (worst > 0.08 + 3 * Math.sqrt((0.08 * 0.92) / FILES)) process.exitCode = 1;

// And how often does it miss a real difference? Group A picks 50, the others 75, with 15 wins and 45 losses in each.
let missed = 0;
for (let f = 0; f < FILES; f++) {
  const g = normals(f + 5000);
  const rows = Array.from({ length: 300 }, (_, i) => {
    const win = i % 4 === 0,
      group = Math.floor(i / 60);
    return `${(g() + (win && group > 0 ? 0.9539 : 0)).toFixed(4)},${win ? "yes" : "no"},${"ABCDE"[group]}`;
  });
  if (
    !analyze(parseCsv("score,won,region\n" + rows.join("\n")), { resamples: 1 }).segments.find(
      (s) => s.name === "A",
    ).flagged
  )
    missed++;
}
console.log(
  `A group that truly picks 50 among others at 75 goes unnoticed in ${((100 * missed) / FILES).toFixed(1)}% of files.`,
);
