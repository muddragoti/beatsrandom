// Two scores in one file. The one that is really better may be called better. One that only looks better never should.
// npm run bench:versus. The leads are invented, so the right answer is known.
// A number of files can be given, as in `node bench/versus.mjs 20`. Ends with an error when too many answers are wrong.
import { analyze, parseCsv } from "../dist/core/index.js";
import { rng } from "../dist/core/math.js";

const FILES = Number(process.argv[2] ?? 200),
  LEADS = 3000,
  /** A useless lead of the new score may be taken for a real one this often. */
  AT_MOST = 0.05,
  DAY = 864e5,
  START = Date.UTC(2025, 0, 1),
  chance = (x) => 1 / (1 + Math.exp(-x)),
  points = (x) => Math.max(1, Math.min(99, Math.round(50 + 16 * x))),
  /** Close enough to a bell curve for this. */
  bell = (r) => (r() + r() + r() + r() + r() + r() - 3) / Math.SQRT1_2;

/** Each returns [old score, new score, won, region, day of the year]. `q` is what a lead is really worth. */
const plain = (old, fresh, cleared) => (r) => {
  const q = bell(r),
    won = r() < chance(-1.3 + q);
  return [
    points(old * q + bell(r)),
    !won && r() < cleared ? 0 : points(fresh * q + bell(r)),
    won,
    "North",
    365 * r(),
  ];
};
const kinds = [
  ["The new score really is better", true, plain(0.6, 1.4, 0)],
  ["Both are equally good", false, plain(0.8, 0.8, 0)],
  ...[15, 20, 30].map((n) => [
    `The new score is worse, and ${n} in 100 lost leads were set to 0`,
    false,
    plain(0.8, 0.5, n / 100),
  ]),
  [
    "The new score is mostly points for the region that wins more",
    false,
    (r) => {
      const q = bell(r),
        g = Math.floor(3 * r());
      return [
        points(0.8 * q + bell(r)),
        points(0.5 * q + 1.1 * (g - 1) + 0.8 * bell(r)),
        r() < chance(-1.5 + 0.8 * (g - 1) + q),
        ["North", "South", "West"][g],
        365 * r(),
      ];
    },
  ],
  [
    "The new score went up over a year in which more was won",
    false,
    (r) => {
      const q = bell(r),
        t = r();
      return [
        points(0.8 * q + bell(r)),
        points(0.5 * q + 3 * (t - 0.5) + 0.8 * bell(r)),
        r() < chance(-1.5 + 2.4 * (t - 0.5) + q),
        "North",
        365 * t,
      ];
    },
  ],
];

let wrong = 0;
for (const [name, better, make] of kinds) {
  let ahead = 0,
    named = 0;
  for (let s = 0; s < FILES; s++) {
    const r = rng(s * 7919 + 1),
      rows = ["Lead ID,Old Score,New Score,Outcome,Region,Create Date"];
    for (let i = 0; i < LEADS; i++) {
      const [old, fresh, won, region, day] = make(r),
        created = new Date(START + Math.floor(day) * DAY).toISOString().slice(0, 10);
      rows.push(`L${i},${old},${fresh},${won ? "Won" : "Lost"},${region},${created}`);
    }
    const { versus } = analyze(parseCsv(rows.join("\n")), { resamples: 5, mapping: { score: 1, versus: 2 } });
    if (versus?.ahead === "other") ahead++;
    if (versus?.better === "other") named++;
  }
  const fine = better ? named >= 0.9 * FILES : named <= AT_MOST * FILES;
  if (!fine) wrong++;
  console.log(
    `${name}: ahead in ${ahead} of ${FILES} files, called better in ${named}${fine ? "" : "  <- wrong too often"}`,
  );
}
if (wrong) process.exitCode = 1;
