// Scores that look good for the wrong reason, beside useful ones that look much like them.
// npm run bench:reasons, about 5 minutes. The leads are invented, so the right answer is known.
// A number of files can be given, as in `node bench/reasons.mjs 20`. Ends with an error when too many answers are wrong.
import { analyze, parseCsv } from "../dist/core/index.js";
import { rng } from "../dist/core/math.js";

const FILES = Number(process.argv[2] ?? 200),
  /** Of these answers at least so many have to be right. */
  ENOUGH = 0.9,
  LEADS = 1500,
  chance = (x) => 1 / (1 + Math.exp(-x)),
  scale = (x) => Math.max(0, Math.min(100, Math.round(50 + 25 * x))),
  REGIONS = ["North", "South", "West"];

const yes = (v) => /^(Yes|Only just)/.test(v.title),
  no = (v) => !yes(v),
  /** Either a yes, or a question that says what is missing. Never "it is not the score". */
  notRefused = (v) => yes(v) || v.kind === "calls-or-score" || v.kind === "groups-or-score",
  DAY = 864e5,
  START = Date.UTC(2025, 0, 1),
  day = (x) => new Date(START + Math.floor(x) * DAY).toISOString().slice(0, 10);

/** Useless. High scores are called more in the first week, and calls are what wins. */
const pushed = (r) => {
  const skill = 2 * r() - 1,
    calls = Math.max(1, Math.round(4 + 3 * skill + 2 * (r() - 0.5)));
  return [scale(skill), r() < 0.06 * calls, calls];
};
/** Useful, reps call high scores more, and go on calling the leads that go well. */
const followed = (more) => (r) => {
  const skill = 2 * r() - 1,
    won = r() < chance(-1.5 + 1.6 * skill),
    first = Math.max(1, Math.round(4 + 1.5 * skill + 3 * (r() - 0.5)));
  return [scale(skill), won, first + (won ? more : 0)];
};
/** The same, with the days on which each lead came and was won. */
const dated = (make, wait) => (r) => [...make(r), day(300 * r()), wait * (0.5 + r())];
/** Useful. Leads go to three teams by their score, except for some that are handed on at random. */
const routed = (moved) => (r) => {
  const skill = 2 * r() - 1,
    s = scale(skill),
    team = r() < moved ? ["Senior", "Core", "Junior"][Math.floor(3 * r())] : null;
  return [s, r() < chance(-1.5 + 1.6 * skill), team ?? (s >= 58 ? "Senior" : s >= 42 ? "Core" : "Junior")];
};
/** The same, but the chance to win jumps at one score, and is the same above it and the same below. */
const jumping = (r) => {
  const s = Math.floor(100 * r()),
    team = r() < 0.25 ? Math.floor(3 * r()) : Math.floor(s / 33.4);
  return [s, r() < (s >= 67 ? 0.4 : 0.08), ["Junior", "Core", "Senior"][team]];
};
/** Points for where a lead came from, and points for behaviour that makes a win less likely. */
const upside = (r) => {
  const [source, points, rate] = [
      ["Demo request", 40, 0.3],
      ["Webinar", 25, 0.17],
      ["Content download", 10, 0.09],
      ["Cold list", 0, 0.05],
    ][Math.floor(4 * r())],
    active = r();
  return [
    Math.round(1.4 * points + 25 * active),
    r() < chance(Math.log(rate / (1 - rate)) - 2 * (active - 0.5)),
    source,
  ];
};
/** Useful. Points for where a lead came from, and for behaviour that matters a little whatever the source. */
const sourced = (r) => {
  const [source, points, rate] = [
      ["Demo request", 40, 0.3],
      ["Webinar", 25, 0.17],
      ["Content download", 10, 0.09],
      ["Cold list", 0, 0.05],
    ][Math.floor(4 * r())],
    active = r();
  return [Math.round(points + 30 * active), r() < chance(Math.log(rate / (1 - rate)) + active - 0.5), source];
};
/** Useful. The call plan gives each tenth of the scores its own number of calls, and calls change nothing. */
const planned = (r) => {
  const skill = 2 * r() - 1,
    s = Math.max(0, Math.min(100, Math.round(50 + 50 * skill)));
  return [s, r() < chance(-1.5 + 1.6 * skill), 1 + Math.min(9, Math.floor(s / 10.001))];
};
/** Useless, and some lost leads were set to another score. */
const cleared = (score, to) => (r) => {
  const won = r() < 0.25;
  return [won ? score(r) : (to(r) ?? score(r)), won, "North"];
};

/** Each returns [score, won, another column]. The skill of a lead runs from -1 to 1. */
const teams = (lift, rate) => (r) => {
  const g = Math.floor(3 * r()),
    skill = 2 * r() - 1 + g * lift;
  return [scale(skill), r() < rate(skill, g), REGIONS[g]];
};
const kinds = [
  [
    "Useful, and the regions differ too",
    yes,
    "Region",
    teams(0.3, (s, g) => chance(-1.8 + 1.6 * s + 0.2 * g)),
  ],
  ["Useless inside each region", no, "Region", teams(0.8, (_, g) => [0.05, 0.2, 0.4][g])],
  [
    "The same, and no two regions share a score",
    no,
    "Region",
    (r) => {
      const g = Math.floor(3 * r());
      return [6 + 30 * g + Math.floor(28 * r()), r() < [0.05, 0.2, 0.4][g], REGIONS[g]];
    },
  ],
  ["Useful, and leads go to three teams by their score", notRefused, "Owner Team", routed(0)],
  ["The same, and 5 in 100 are handed on at random", notRefused, "Owner Team", routed(0.05)],
  ["The same, and 10 in 100 are handed on at random", notRefused, "Owner Team", routed(0.1)],
  [
    "Useful, and 3 leads in 10 honestly score 0",
    yes,
    "Region",
    (r) => {
      const none = r() < 0.3,
        skill = 2 * r() - 1;
      return [none ? 0 : scale(skill), !none && r() < chance(-1 + 1.6 * skill), "North"];
    },
  ],
  [
    "Useless, and 4 in 10 lost leads were set to 0",
    no,
    "Region",
    (r) => {
      const won = r() < 0.25;
      return [!won && r() < 0.4 ? 0 : scale(2 * r() - 1), won, "North"];
    },
  ],
  [
    "The same, and 1 lead in 10 honestly scores 0",
    no,
    "Region",
    (r) => {
      const won = r() < 0.25,
        zero = r() < 0.1 || (!won && r() < 0.4);
      return [zero ? 0 : scale(2 * r() - 1), won, "North"];
    },
  ],
  [
    "The same, and honest scores run from -20 to 99",
    no,
    "Region",
    (r) => {
      const won = r() < 0.25;
      return [!won && r() < 0.4 ? 0 : Math.round(119 * r()) - 20, won, "North"];
    },
  ],
  [
    "Useful, calls follow nothing, a quarter not written down",
    yes,
    "Number of calls",
    (r) => {
      const skill = 2 * r() - 1;
      return [scale(skill), r() < chance(-1.5 + 1.6 * skill), r() < 0.25 ? "" : 1 + Math.floor(12 * r())];
    },
  ],
  [
    "Useless, calls follow the score, a quarter not written down",
    no,
    "Number of calls",
    (r) => {
      const skill = 2 * r() - 1,
        calls = 1 + Math.floor(15 * (0.3 * (skill + 1) + 0.4 * r()));
      return [scale(skill), r() < 0.03 * calls, r() < 0.25 ? "" : calls];
    },
  ],
  [
    "Useless, a grade from A to D, and 4 in 10 lost leads were set to D",
    no,
    "Region",
    cleared(
      (r) => "ABCD"[Math.floor(4 * r())],
      (r) => (r() < 0.4 ? "D" : null),
    ),
  ],
  [
    "Useless, and lost leads were set to 0 or to 5",
    no,
    "Region",
    cleared(
      (r) => scale(2 * r() - 1),
      (r) => [0, 5][Math.floor(4 * r())] ?? null,
    ),
  ],
  ["Useful, reps follow it, all calls counted", notRefused, "Number of calls", followed(2)],
  ["Useful, reps follow it, calls of 90 days", notRefused, "Calls within 90 days", followed(2)],
  ["Useful, reps follow it, calls of the first week", yes, "Calls in first week", dated(followed(0), 40)],
  ["The same, but deals are won within days", notRefused, "Calls in first week", dated(followed(2), 4)],
  ["Useful, with points for where a lead came from", yes, "Lead Source", sourced],
  ["Backwards inside every source a lead came from", no, "Lead Source", upside],
  ["Useful, wins jump at one score, and teams follow it", notRefused, "Owner Team", jumping],
  ["Useful, and a call plan follows it", notRefused, "Calls in first week", dated(planned, 40)],
  ["Useless, reps follow it, calls of the first week", no, "Calls in first week", dated(pushed, 40)],
];

let wrong = 0;
for (const [name, right, column, make] of kinds) {
  const seen = {};
  let good = 0;
  for (let s = 0; s < FILES; s++) {
    const r = rng(s * 7919 + 1),
      rows = [`Lead ID,Lead Score,Outcome,${column},Create Date,Close Date`];
    for (let i = 0; i < LEADS; i++) {
      const [score, won, other, created = "", wait = 0] = make(r),
        closed = won && created ? new Date(Date.parse(created) + wait * DAY).toISOString().slice(0, 10) : "";
      rows.push(`L${i},${score},${won ? "Won" : "Lost"},${other},${created},${closed}`);
    }
    const { verdict } = analyze(parseCsv(rows.join("\n")), { resamples: 5 });
    seen[verdict.title] = (seen[verdict.title] ?? 0) + 1;
    if (right(verdict)) good++;
  }
  if (good < ENOUGH * FILES) wrong++;
  console.log(`\n${name}: right for ${good} of ${FILES} files`);
  for (const [k, n] of Object.entries(seen).sort((a, b) => b[1] - a[1]))
    console.log(`  ${String(n).padStart(4)}  ${k}`);
}
if (wrong) {
  console.error(`\n${wrong} of ${kinds.length} kinds were answered wrongly too often.`);
  process.exitCode = 1;
}
