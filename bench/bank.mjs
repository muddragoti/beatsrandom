// Runs the leak check on real data: 41,188 bank sales calls, 2008 to 2010.
// Moro, Cortez and Rita (2014), UCI Machine Learning Repository, CC BY 4.0, https://doi.org/10.24432/C5K306
// Needs `npm run build:lib` first and `unzip` or `tar` on the path.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { analyze, parseCsv } from "../dist/core/index.js";
import { challenge } from "../dist/core/challenger.js";
import { readField } from "../dist/core/fields.js";
import { columnPower } from "../dist/core/leaks.js";

const dir = fileURLToPath(new URL("./data/", import.meta.url));
const csv = dir + "bank-additional/bank-additional-full.csv";
if (!existsSync(csv)) {
  mkdirSync(dir, { recursive: true });
  let res;
  for (let wait = 5; !res?.ok; wait *= 3) {
    res = await fetch("https://archive.ics.uci.edu/static/public/222/bank+marketing.zip").catch((e) => ({
      status: e.message,
    }));
    if (!res.ok && wait > 45) throw new Error(`Download failed: ${res.status}`);
    if (!res.ok) await new Promise((r) => setTimeout(r, wait * 1000));
  }
  writeFileSync(dir + "outer.zip", Buffer.from(await res.arrayBuffer()));
  const open = (zip) => {
    try {
      execFileSync("unzip", ["-oq", zip], { cwd: dir });
    } catch {
      execFileSync("tar", ["-xf", zip], { cwd: dir });
    }
  };
  open("outer.zip");
  open("bank-additional.zip");
}
const text = readFileSync(csv, "utf8");
console.log("sha256", createHash("sha256").update(text).digest("hex"));
const table = parseCsv(text);

// The file is in date order but has no date column. Give each row an evenly spaced stand-in date so that
// "earlier" and "later" mean what the authors say they mean.
const from = Date.UTC(2008, 4, 1),
  to = Date.UTC(2010, 10, 30),
  n = table.rows.length;
table.headers.push("order_date");
table.rows.forEach((r, i) => r.push(new Date(from + ((to - from) * i) / n).toISOString().slice(0, 10)));

// The bank had no lead score. "previous" (earlier contacts with this person) stands in as a plain one-number score.
const at = (h) => table.headers.indexOf(h);
const won = Uint8Array.from(table.rows, (r) => (r[at("y")] === "yes" ? 1 : 0));
console.log(`${n} calls, ${won.reduce((a, b) => a + b, 0)} sales`);
console.log("\nHow often each column alone picks the winner, in 100 tries:");
table.headers
  .filter((h) => !["y", "order_date"].includes(h))
  .map((h) => [
    h,
    columnPower(
      readField(
        h,
        table.rows.map((r) => r[at(h)]),
      ),
      won,
    ),
  ])
  .sort((a, b) => b[1] - a[1])
  .forEach(([h, p]) => console.log(`  ${h.padEnd(16)}${(p * 100).toFixed(1)}`));

const t0 = performance.now();
const r = analyze(table, {
  mapping: {
    score: at("previous"),
    outcome: at("y"),
    created: at("order_date"),
    outcomeDate: -1,
    segment: at("contact"),
    won: ["yes"],
    lost: ["no"],
  },
});
console.log(`\nFull report in ${Math.round(performance.now() - t0)} ms`);
console.log(
  "Flagged:",
  r.leaks.map((l) => `${l.column} (${l.level}, ${(l.power * 100).toFixed(1)})`).join(", ") || "nothing",
);
console.log("Verdict:", r.verdict.title);
// The README and docs/statistics.md quote this. They must not go on doing so when it stops being true.
if (r.leaks.map((l) => l.column).join() !== "duration") {
  console.error("Only `duration` should be flagged.");
  process.exitCode = 1;
}
// "previous" stopped working halfway, so the report asks when it changed and shows no points table. Here is what one would have done.
const flagged = new Set(r.leaks.map((l) => l.column)),
  c = challenge(
    table.headers
      .filter((h) => !["y", "order_date", "previous"].includes(h) && !flagged.has(h))
      .map((h) =>
        readField(
          h,
          table.rows.map((x) => x[at(h)]),
        ),
      )
      .filter((f) => f.kind === "number" || f.kind === "category"),
    Float64Array.from(table.rows, (x) => Number(x[at("previous")])),
    won,
    Float64Array.from(table.rows, (x) => Date.parse(x[at("order_date")])),
    Infinity,
  );
if (typeof c !== "string") {
  console.log(
    `Points table without flagged columns, tested on the later ${c.testLeads} calls: ${(c.challenger.auc * 100).toFixed(1)} (${(c.challenger.low * 100).toFixed(1)} to ${(c.challenger.high * 100).toFixed(1)}); "previous" alone: ${(c.score.auc * 100).toFixed(1)}`,
  );
  console.log("Columns used:", c.rules.map((x) => x.column).join(", "));
}
