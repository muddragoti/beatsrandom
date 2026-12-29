import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { run } from "../src/cli/main.js";
import { analyze, detectMapping, parseCsv, rebuild, toMarkdown } from "../src/core/index.js";
import { rng } from "../src/core/math.js";
import { file, type Row } from "./helpers.js";

/**
 * HubSpot describes this export but does not show its header row, so these files follow the description: one row for each record,
 * its values from newest to oldest, each beside the UTC time it was set. Nobody has tried a real one yet.
 */
const DAY = 86_400_000,
  START = Date.UTC(2026, 0, 5),
  day = (t: number) => new Date(t).toISOString().slice(0, 10),
  time = (t: number) => new Date(t).toISOString().slice(0, 16).replace("T", " ");

interface Lead {
  id: number;
  created: number;
  won: boolean;
  /** Score and the day after creation it was set, oldest first. */
  scores: [number, number][];
}
/** The score of day one knows nothing. Winning raises it, so today's looks brilliant. */
function leads(n = 600, seed = 5): Lead[] {
  const r = rng(seed);
  return Array.from({ length: n }, (_, i) => {
    const won = r() < 0.3,
      first = Math.round(r() * 60);
    return {
      id: 9000 + i,
      created: START + (i % 90) * DAY,
      won,
      scores: [[first, 0.2], ...(won ? [[Math.min(99, first + 40), 20] as [number, number]] : [])],
    };
  });
}
const list = (all: Lead[]) =>
  parseCsv(
    file([
      ["Record ID", "Contact Score", "Outcome", "Create Date", "Close Date"],
      ...all.map((l): Row => [
        l.id,
        l.scores.at(-1)![0],
        l.won ? "Won" : "Lost",
        day(l.created),
        day(l.created + 21 * DAY),
      ]),
    ]),
  );
const wide = (all: Lead[], pair = (v: number, t: number): (string | number)[] => [v, time(t)]) => {
  const most = Math.max(...all.map((l) => l.scores.length)),
    head = pair(1, 0).map((x) => (typeof x === "number" ? "Value" : x.includes(":") ? "Updated" : "Source"));
  return parseCsv(
    file([
      ["Record ID", ...Array.from({ length: most }, () => head).flat()],
      ...all.map((l): Row => {
        const cells = [...l.scores].reverse().flatMap(([v, d]) => pair(v, l.created + d * DAY));
        return [l.id, ...cells, ...Array<string>(most * head.length - cells.length).fill("")];
      }),
    ]),
  );
};
const put = (t: ReturnType<typeof list>, h: ReturnType<typeof list>, days?: number) =>
  rebuild(t, h, detectMapping(t), days);

describe("putting back the score of the day a lead arrived", () => {
  it("turns a score that knew the answer back into the coin it was", () => {
    const all = leads(),
      t = list(all);
    expect(analyze(t).result!.auc).toBeGreaterThan(0.85);
    const x = put(t, wide(all)),
      r = analyze(x.table, { rebuilt: x.rebuilt });
    expect(r.result!.auc).toBeCloseTo(0.5, 1);
    expect(x.rebuilt).toMatchObject({
      days: 1,
      changed: all.filter((l) => l.won).length,
      compared: 600,
      cut: 0,
    });
    expect(toMarkdown(r)).toContain("These are the scores each lead had one day after it was created");
  });
  it.each<[string, (v: number, t: number) => (string | number)[]]>([
    ["the time before the value", (v, t) => [time(t), v]],
    ["who made each change", (v, t) => [v, time(t), "CRM_UI"]],
    ["the time zone in words", (v, t) => [v, `${time(t)} UTC`]],
    [
      "times such as 1/31/2026 4:05 PM",
      (v, t) => [v, new Date(t).toLocaleString("en-US", { timeZone: "UTC" }).replace(",", "")],
    ],
  ])("reads a file with %s", (_, pair) => {
    const all = leads();
    expect(put(list(all), wide(all, pair)).table.rows).toEqual(put(list(all), wide(all)).table.rows);
  });
  it("reads one row for each change as well", () => {
    const all = leads(),
      long = parseCsv(
        file([
          ["Record ID", "Value", "Updated"],
          ...all.flatMap((l) => l.scores.map(([v, d]): Row => [l.id, v, time(l.created + d * DAY)])),
        ]),
      );
    expect(put(list(all), long).table.rows).toEqual(put(list(all), wide(all)).table.rows);
  });
  it("uses the day that was asked for", () => {
    const all = leads();
    expect(put(list(all), wide(all), 18).rebuilt.changed).toBeGreaterThan(0);
    expect(put(list(all), wide(all), 19).rebuilt.changed).toBe(0);
  });
  it("leaves out leads won or lost by then, and those without a created date", () => {
    const all = leads(),
      t = list(all);
    t.rows[0]![4] = t.rows[0]![3]!;
    t.rows[1]![3] = "";
    expect(put(t, wide(all)).rebuilt).toMatchObject({ decided: 1, undated: 1 });
  });
  it("leaves out a lead whose history was cut off, for either of HubSpot's limits", () => {
    for (const limit of [45, 20]) {
      const all = leads(),
        busy = all[3]!;
      busy.scores = Array.from({ length: limit }, (_, k): [number, number] => [k, 30 + k]);
      expect(put(list(all), wide(all)).rebuilt.cut).toBe(1);
      busy.scores.pop();
      expect(put(list(all), wide(all)).rebuilt.cut).toBe(0);
    }
  });
  it("refuses what does not belong together, and says why", () => {
    const all = leads(),
      t = list(all),
      other = leads(600, 77).map((l, i) => ({ ...l, scores: [[(i * 13) % 100, 0.1]] as [number, number][] }));
    expect(() => put(t, wide(other))).toThrow(/history of another score/);
    expect(() => put(t, wide(all.map((l) => ({ ...l, id: l.id + 5000 }))))).toThrow(
      /scored leads are in the history file/,
    );
    expect(() => put(t, parseCsv("Name,Value\na,1\nb,2"))).toThrow(/no column called "Record ID"/);
    expect(() => put(t, parseCsv("Record ID,Value\n1,1\n2,2"))).toThrow(/1 column of numbers and 0 of dates/);
    expect(() => rebuild(t, wide(all), { score: 1, created: -1, outcomeDate: -1 })).toThrow(/Create Date/);
  });
  it("works from the terminal", async () => {
    const dir = mkdtempSync(join(tmpdir(), "beatsrandom-")),
      all = leads(),
      csv = (t: ReturnType<typeof list>) => file([t.headers, ...t.rows]);
    writeFileSync(join(dir, "leads.csv"), csv(list(all)));
    writeFileSync(
      join(dir, "history.csv"),
      file([
        ["Record ID", "Value", "Updated"],
        ...all.flatMap((l) => l.scores.map(([v, d]): Row => [l.id, v, time(l.created + d * DAY)])),
      ]),
    );
    const out: string[] = [],
      io = { out: (s: string) => out.push(s), err: (s: string) => out.push(s), env: {}, color: false };
    expect(await run([join(dir, "leads.csv"), "--history", join(dir, "history.csv")], io)).toBe(0);
    const text = out.join("\n").replace(/\s+/g, " ");
    expect(text).toContain("the scores each lead had one day after it was created");
    expect(text).not.toContain("Was this score read on the day each lead arrived");
    expect(await run([join(dir, "leads.csv"), "--history", join(dir, "leads.csv")], io)).toBe(1);
  });
});
