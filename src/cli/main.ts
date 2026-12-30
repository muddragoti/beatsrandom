#!/usr/bin/env node
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  analyze,
  answered,
  columnValues,
  detectMapping,
  EVERYONE_ELSE,
  guessOutcome,
  InputError,
  isOpen,
  readOutcome,
  readTable,
  rebuild,
  shareFacts,
  shareSvg,
  sinceLast,
  toMarkdown,
  type Before,
  type Mapping,
  type Table,
} from "../core/index.js";
import { PullError, pullHubSpot } from "./hubspot.js";
import { COLOR, PLAIN, render } from "./terminal.js";

const HELP = `
  beatsrandom: does your lead score beat a coin flip?

  Check a file
    beatsrandom leads.csv             (or an Excel file, leads.xlsx)
    beatsrandom demo                     try it on invented leads

    --score <column>                     column names, when the guess is wrong
    --outcome <column>
    --won <a,b>  --lost <a,b>            which outcome values count
    --lost-column <column>               where lost leads are marked, when not in the outcome.
                                         "none" counts everyone who was not won as lost
    --created <column>  --closed <column>
    --segment <column>                   groups to compare, such as a region. "none" for no groups
    --company <column>                   which leads belong to one company. "none" if no column says so
    --versus <column>                    another score in the file, to compare with the first
    --history <file>  --days <n>         HubSpot's export of the score's property history. Puts back the
                                         score each lead had n days after it was created (default 1)
    --since <yyyy-mm-dd>                 only leads created since then, for a score that was changed
    --json                               full report as JSON
    --md <file>  --card <file.svg>       save a report or a share card
    --fail-under <50-100>                exit 2 if the score picks fewer winners in 100
    --compare <last.json>                exit 2 if it clearly got worse since an earlier --json report
    --seed <number>

  Rebuild past scores from HubSpot (read only)
    HUBSPOT_TOKEN=... beatsrandom pull hubspot --score-property <your_score_property>
      --lost-property hs_lead_status --lost unqualified,bad_timing --out leads.csv
    --score-property <name>              its internal name: Settings, Properties, your score, "</>"
    --days <n>                           score as it stood n days after creation (default 1)
    --outcome-property <name>            default lifecyclestage
    --won <a,b>                          default customer
    --lost <a,b>                         values that mean lost. All other contacts are marked open
    --lost-property <name>               where those values are, when not in the outcome property
    --include <a,b>                      other properties, as they stood that day
    --created-after <yyyy-mm-dd>

  Exit codes: 0 fine, 1 problem with the input, 2 below --fail-under or worse than --compare, 3 no verdict possible.
`;

const list = (s: string) =>
  s
    .split(",")
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
class UsageError extends Error {}

function column(t: Table, name: string): number {
  const i = t.headers.findIndex((h) => h.toLowerCase() === name.trim().toLowerCase());
  if (i < 0)
    throw new UsageError(
      `There is no column called "${name}". Columns in this file: ${t.headers.join(", ")}.`,
    );
  return i;
}

/** The core asks for a choice in words that suit the web page too. This says how to make it here. */
function flagFor(message: string): string {
  const m = /^No (score|outcome) column|(?:marked|recognised) as a (win|loss)/.exec(message);
  return !m
    ? ""
    : m[1]
      ? ` Name it with --${m[1]} "column name".`
      : ` Name them with ${m[2] === "win" ? '--won "first value,second value".' : '--lost "first value,second value", and add --lost-column "column name" if they are in another column.'}`;
}

/** What --won, --lost and --lost-column say about who was won and who was lost. */
function countAs(t: Table, now: Mapping, won?: string, lost?: string, lostColumn?: string): Partial<Mapping> {
  if (!won && !lost && !lostColumn) return {};
  const said = {
    won: won ? list(won) : now.won,
    rivals: [],
    weak: false,
    sure: Boolean(lost ?? lostColumn),
    ...(won ? { filledMeansWon: false } : {}),
  };
  const ask = (c: number, values: string[], more = "") =>
    new UsageError(
      `Say which values in "${t.headers[c]}" mean lost, with --lost. Values it holds: ${values.slice(0, 12).join(", ")}.${more}`,
    );
  if (lostColumn === "none") return { ...said, lostColumn: EVERYONE_ELSE };
  const holds = new Set(
    now.outcome < 0 ? [] : columnValues(t, now.outcome).map((x) => x.trim().toLowerCase()),
  );
  // "--lost no_budget" means the status column when the outcome itself does not hold that value.
  const elsewhere = lostColumn
    ? column(t, lostColumn)
    : lost && list(lost).some((x) => holds.has(x))
      ? -1
      : (now.lostColumn ?? -1);
  if (elsewhere >= 0) {
    const g = guessOutcome(columnValues(t, elsewhere)),
      values = lost ? list(lost) : g.lost;
    // A column of dates, such as "Lost time", marks a lead as lost by holding one.
    if (!lost && g.byDate && elsewhere !== now.outcome)
      return { ...said, lostColumn: elsewhere, lost: [], lostFilled: true };
    if (!values.length) throw ask(elsewhere, g.unknown);
    return { ...said, lostColumn: elsewhere, lost: values, lostFilled: false };
  }
  const g = guessOutcome(now.outcome < 0 ? [] : columnValues(t, now.outcome));
  // Only values that clearly mean lost, or the single other value there is. An open stage is not a loss.
  const rest = g.unknown.filter((x) => !said.won.includes(x)),
    clear = g.lost.length ? g.lost : rest.length === 1 && !isOpen(rest[0]!) ? rest : [];
  const values = lost ? list(lost) : clear.filter((x) => !said.won.includes(x));
  if (now.outcome >= 0 && !values.length)
    throw ask(
      now.outcome,
      [...g.won, ...rest],
      " If lost leads are marked in another column, name it with --lost-column.",
    );
  return { ...said, filledMeansWon: false, lostColumn: -1, lost: values };
}

/** An earlier report, as --json wrote it. */
function earlier(path: string): Before {
  let r: Partial<Before> | null = null;
  try {
    r = JSON.parse(readFileSync(path, "utf8")) as Partial<Before> | null;
  } catch {
    // Said below, whatever the reason was.
  }
  const x = r?.result;
  if (!x || [x.auc, x.se, x.low, x.high, x.wins, x.losses].some((n) => typeof n !== "number"))
    throw new UsageError(
      `${path} holds no earlier result. Save one with: beatsrandom leads.csv --json > last.json`,
    );
  return { result: x };
}

export interface Io {
  out(s: string): void;
  err(s: string): void;
  env: Record<string, string | undefined>;
  color: boolean;
  fetch?: typeof fetch;
}

export async function run(argv: string[], io: Io): Promise<number> {
  try {
    const { values: v, positionals: pos } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        help: { type: "boolean", short: "h" },
        version: { type: "boolean", short: "v" },
        json: { type: "boolean" },
        score: { type: "string" },
        outcome: { type: "string" },
        won: { type: "string" },
        lost: { type: "string" },
        "lost-column": { type: "string" },
        created: { type: "string" },
        closed: { type: "string" },
        segment: { type: "string" },
        company: { type: "string" },
        since: { type: "string" },
        versus: { type: "string" },
        history: { type: "string" },
        md: { type: "string" },
        card: { type: "string" },
        "fail-under": { type: "string" },
        compare: { type: "string" },
        seed: { type: "string" },
        "score-property": { type: "string" },
        "outcome-property": { type: "string" },
        "lost-property": { type: "string" },
        days: { type: "string" },
        include: { type: "string" },
        "created-after": { type: "string" },
        out: { type: "string" },
        "base-url": { type: "string" },
      },
    });
    if (v.version) {
      io.out(
        (
          JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as {
            version: string;
          }
        ).version,
      );
      return 0;
    }
    if (v.help || pos.length === 0) {
      io.out(HELP);
      return v.help ? 0 : 1;
    }

    if (pos[0] === "pull") {
      if (pos[1] !== "hubspot") throw new UsageError("Only HubSpot is supported: beatsrandom pull hubspot");
      const token = io.env.HUBSPOT_TOKEN;
      if (!token)
        throw new UsageError(
          "Set HUBSPOT_TOKEN to a HubSpot service key with the scope crm.objects.contacts.read.",
        );
      if (!v["score-property"])
        throw new UsageError(
          "Say which property holds the score: --score-property <name>. Its internal name is in HubSpot under Settings, Properties.",
        );
      if (!v.lost)
        throw new UsageError(
          "Say which values mean lost, for example: --lost-property hs_lead_status --lost unqualified,bad_timing. Contacts that are neither won nor lost are marked open, not lost.",
        );
      const days = Number(v.days ?? 1);
      if (!(days >= 0)) throw new UsageError("--days must be zero or more.");
      const createdAfter = v["created-after"] ? Date.parse(v["created-after"]) : undefined;
      if (Number.isNaN(createdAfter))
        throw new UsageError("--created-after must be a date such as 2026-01-31.");
      const r = await pullHubSpot({
        token,
        scoreProperty: v["score-property"],
        outcomeProperty: v["outcome-property"] ?? "lifecyclestage",
        won: v.won ? list(v.won) : ["customer"],
        lost: list(v.lost),
        days,
        ...(v["lost-property"] ? { lostProperty: v["lost-property"] } : {}),
        ...(v.include
          ? {
              include: v.include
                .split(",")
                .map((x) => x.trim())
                .filter(Boolean),
            }
          : {}),
        ...(createdAfter !== undefined ? { createdAfter } : {}),
        ...(v["base-url"] ? { baseUrl: v["base-url"] } : {}),
        ...(io.fetch ? { fetch: io.fetch } : {}),
        onProgress: (n) => {
          if (n % 1000 === 0) io.err(`  ${n.toLocaleString("en-US")} contacts read`);
        },
      });
      const d = r.dropped;
      io.err(
        `  ${r.kept.toLocaleString("en-US")} contacts kept, ${r.open.toLocaleString("en-US")} of them still open. Left out: ${d.tooNew} created less than ${days} days ago, ${d.decidedAlready} won or lost before that day, ${d.historyCut} whose history no longer reaches back that far, ${d.merged} made by merging contacts, ${d.noCreateDate} with no creation date, ${d.notReturned} that HubSpot listed but did not send.`,
      );
      for (const u of r.unknown)
        io.err(
          `  ${u.property}: the value on that day is gone for ${u.contacts.toLocaleString("en-US")} contacts, so ${u.leftOut ? "the column was left out" : "those cells are blank"}.`,
        );
      if (v.out) {
        writeFileSync(v.out, r.csv);
        io.err(`  Saved to ${v.out}. Next: beatsrandom ${v.out}`);
      } else io.out(r.csv.trimEnd());
      return 0;
    }

    const isDemo = pos[0] === "demo";
    const names = ["working", "coin-flip", "backwards", "leaky"];
    if (isDemo && pos[1] && !names.includes(pos[1])) throw new UsageError(`Demos: ${names.join(", ")}.`);
    const file = isDemo
      ? new URL(`../../demo/${pos[1] ?? "coin-flip"}-score.csv`, import.meta.url)
      : pos[0] === "-"
        ? 0
        : pos[0]!;
    const read = async (path: string | URL | number) => {
      try {
        return await readTable(readFileSync(path));
      } catch (e) {
        if (e instanceof InputError) throw e;
        throw new UsageError(`Could not read ${String(path)}. Check the path.`);
      }
    };
    const table = await read(file);
    const found = detectMapping(table);
    const m: Partial<Mapping> = {};
    // A column that was named is no longer in question.
    if (v.score) Object.assign(m, { score: column(table, v.score), scoreRivals: [] });
    if (v.created) m.created = column(table, v.created);
    if (v.closed) m.outcomeDate = column(table, v.closed);
    if (v.segment) m.segment = v.segment.trim().toLowerCase() === "none" ? -1 : column(table, v.segment);
    if (v.company) m.company = v.company.trim().toLowerCase() === "none" ? -1 : column(table, v.company);
    if (v.versus) {
      m.versus = column(table, v.versus);
      if (m.score === m.versus) throw new UsageError("--score and --versus name the same column.");
      // Without --score, the one to compare with may be the very column that was taken for the score.
      if (m.score === undefined && found.score === m.versus) {
        const rest = (found.scoreRivals ?? []).filter((c) => c !== m.versus);
        if (rest.length !== 1)
          throw new UsageError(
            `Say which score to compare "${table.headers[m.versus]}" with, using --score.`,
          );
        m.score = rest[0]!;
      }
    }
    if (v.outcome) {
      m.outcome = column(table, v.outcome);
      Object.assign(m, readOutcome(table, m.outcome), { rivals: [], weak: false });
    }
    Object.assign(m, countAs(table, { ...found, ...m }, v.won, v.lost, v["lost-column"]));
    for (const k of ["score", "created", "outcomeDate", "segment"] as const) {
      // A column the person named must not also play a role we guessed.
      if (m[k] === undefined && Object.values(m).includes(found[k])) m[k] = -1;
    }
    if (v.since !== undefined) {
      m.since = Date.parse(v.since);
      if (Number.isNaN(m.since)) throw new UsageError("--since must be a date such as 2026-01-31.");
    }
    const seed = v.seed === undefined ? undefined : Number(v.seed);
    if (seed !== undefined && !Number.isInteger(seed)) throw new UsageError("--seed must be a whole number.");
    let floor: number | null = null;
    if (v["fail-under"] !== undefined) {
      floor = Number(v["fail-under"]);
      if (floor > 0 && floor <= 1) floor *= 100;
      if (!(floor >= 0 && floor <= 100)) throw new UsageError("--fail-under takes a number from 50 to 100.");
    }

    const last = v.compare === undefined ? null : earlier(v.compare);
    const days = Number(v.days ?? 1);
    if (!(days >= 0)) throw new UsageError("--days must be zero or more.");
    const put = v.history ? rebuild(table, await read(v.history), { ...found, ...m }, days) : null;
    const report = analyze(put?.table ?? table, {
      mapping: put ? { ...found, ...m } : m,
      ...(seed !== undefined ? { seed } : {}),
      ...(put ? { rebuilt: put.rebuilt } : {}),
    });
    if (v.md) writeFileSync(v.md, toMarkdown(report));
    if (v.card) {
      const f = shareFacts(report);
      if (f) writeFileSync(v.card, shareSvg(f, { invented: isDemo }));
      else io.err("  No card was saved, because there is no verdict to share.");
    }
    if (v.json) io.out(JSON.stringify(report, null, 2));
    else {
      if (isDemo) io.out("\n  Invented leads, for demonstration only.");
      io.out(render(report, io.color ? COLOR : PLAIN));
      io.out(
        report.verdict.title === "Which leads were lost?"
          ? '  Name the values with --lost "a,b", and their column with --lost-column if it is not the outcome.\n  "--lost-column none" counts everyone else as lost.\n'
          : report.verdict.title === "The score changed over time"
            ? "  Leave out older leads with --since 2026-01-31, using the day the score last changed.\n"
            : report.verdict.title.startsWith("Which column")
              ? "  Name the right columns with --score and --outcome, even if they are the ones above.\n"
              : "  Change these with --score, --outcome, --created and --closed.\n",
      );
    }
    if (!answered(report)) return 3;
    const since = last && sinceLast(last, report);
    if (since) (v.json ? io.err : io.out)(`  ${since.text}\n`);
    if (floor !== null && report.result!.auc * 100 < floor) {
      io.err(
        `  Below the limit: ${(report.result!.auc * 100).toFixed(1)} in 100, and --fail-under is ${floor}.`,
      );
      return 2;
    }
    return since?.worse ? 2 : 0;
  } catch (e) {
    const known =
      e instanceof InputError ||
      e instanceof UsageError ||
      e instanceof PullError ||
      (e as { code?: string }).code?.startsWith("ERR_PARSE_ARGS");
    if (!known) throw e;
    io.err(`\n  ${(e as Error).message}${e instanceof InputError ? flagFor(e.message) : ""}\n`);
    return 1;
  }
}

const entry = process.argv[1];
if (entry && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  process.exitCode = await run(process.argv.slice(2), {
    out: (s) => {
      process.stdout.write(s + "\n");
    },
    err: (s) => {
      process.stderr.write(s + "\n");
    },
    env: process.env,
    color: Boolean(process.stdout.isTTY) && !process.env.NO_COLOR,
  });
}
