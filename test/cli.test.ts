import { createServer, type Server } from "node:http";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { pullHubSpot, type PullOptions } from "../src/cli/hubspot.js";
import { HISTORY_LIMIT, valueAt } from "../src/core/history.js";
import { run } from "../src/cli/main.js";
import type { Report } from "../src/core/index.js";

async function cli(args: string[], env: Record<string, string> = {}) {
  let out = "",
    err = "";
  const code = await run(args, {
    out: (s) => {
      out += s + "\n";
    },
    err: (s) => {
      err += s + "\n";
    },
    env,
    color: false,
  });
  return { code, out, err };
}
const file = (n: string) => `demo/${n}-score.csv`;

describe("command line", () => {
  it("prints a verdict", async () => {
    const r = await cli([file("coin-flip")]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("No better than a coin flip");
  });
  it("labels demo data as invented", async () => {
    expect((await cli(["demo"])).out).toContain("Invented leads");
  });
  it("fails a build below the limit, and accepts either scale", async () => {
    expect((await cli([file("coin-flip"), "--fail-under", "60"])).code).toBe(2);
    expect((await cli([file("working"), "--fail-under", "0.6"])).code).toBe(0);
  });
  it("does not count open leads as lost when only --won is given", async () => {
    const r = JSON.parse(
      (await cli([file("working"), "--outcome", "status", "--won", "won", "--json"])).out,
    ) as { excluded: unknown[]; leads: number };
    expect(r.leads).toBe(1746);
    expect(r.excluded).toHaveLength(1);
  });
  it("prints JSON that parses, and nothing else", async () => {
    expect(JSON.parse((await cli([file("working"), "--json"])).out)).toMatchObject({ version: 1 });
  });
  it("saves a report and a card", async () => {
    const d = mkdtempSync(join(tmpdir(), "br-"));
    await cli([file("working"), "--md", join(d, "r.md"), "--card", join(d, "c.svg")]);
    expect(readFileSync(join(d, "r.md"), "utf8")).toContain("## Win rate by score");
    expect(readFileSync(join(d, "c.svg"), "utf8")).toMatch(/^<svg/);
  });
  it.each([
    [["nope.csv"], "Could not read"],
    [[file("working"), "--score", "zzz"], "There is no column"],
    [[file("working"), "--fail-under", "abc"], "takes a number"],
    [["--wat"], "Unknown option"],
    [["pull", "hubspot"], "Set HUBSPOT_TOKEN"],
  ])("explains %j", async (a, m) => {
    const r = await cli(a);
    expect(r.code).toBe(1);
    expect(r.err).toContain(m);
  });
});

const T0 = Date.UTC(2026, 0, 1),
  DAY = 864e5;
const iso = (d: number) => new Date(T0 + d * DAY).toISOString();
const v = (value: string, d: number) => ({ value, timestamp: iso(d), sourceType: "INTEGRATION" });

describe("score history", () => {
  it("returns the value in force on the day", () => {
    const h = [v("90", 30), v("40", 5), v("10", 0)];
    expect(valueAt(h, T0 + 4 * DAY)).toEqual({ known: true, value: "10" });
    expect(valueAt(h, T0 + 5 * DAY)).toEqual({ known: true, value: "40" });
    expect(valueAt([], T0)).toEqual({ known: true, value: "" });
  });
  it("says unknown when the history may have been cut", () => {
    const h = Array.from({ length: HISTORY_LIMIT }, (_, i) => v(String(i), 100 + i));
    expect(valueAt(h, T0 + 50 * DAY)).toEqual({ known: false });
    expect(valueAt(h, T0 + 101 * DAY)).toEqual({ known: true, value: "1" });
  });
});

describe("HubSpot pull, against a local stand-in server", () => {
  let server: Server | undefined;
  afterEach(() => {
    server?.close();
  });

  function contacts() {
    return Array.from({ length: 230 }, (_, i) => {
      const won = i % 10 === 0;
      const base = {
        id: String(i + 1),
        properties: { createdate: iso(i % 60) },
        propertiesWithHistory: {
          hubspotscore: [...(won ? [v("99", (i % 60) + 20)] : []), v(String(i % 50), i % 60)],
          lifecyclestage: [...(won ? [v("customer", (i % 60) + 20)] : []), v("lead", i % 60)],
        },
      };
      if (i === 1)
        base.propertiesWithHistory.hubspotscore = Array.from({ length: HISTORY_LIMIT }, (_, k) =>
          v(String(k), 90 + k / 100),
        );
      if (i === 2) base.propertiesWithHistory.lifecyclestage = [v("customer", 2)];
      if (i === 3) base.properties.createdate = iso(399.5);
      return base;
    });
  }
  async function start(o: { batchMax?: number; fail?: number[] } = {}) {
    const all = contacts(),
      log: { path: string; auth: string | undefined; size: number; method: string }[] = [];
    const fail = [...(o.fail ?? [])];
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => {
        body += c;
      });
      req.on("end", () => {
        const u = new URL(req.url!, "http://x"),
          j = body ? (JSON.parse(body) as { inputs: { id: string }[] }) : { inputs: [] };
        log.push({
          path: u.pathname,
          auth: req.headers.authorization,
          size: j.inputs.length,
          method: req.method!,
        });
        const send = (s: number, x: unknown, h = {}) => {
          res.writeHead(s, { "content-type": "application/json", ...h });
          res.end(JSON.stringify(x));
        };
        const f = fail.shift();
        if (f)
          return send(
            f,
            { message: `no luck with ${req.headers.authorization}` },
            f === 429 ? { "retry-after": "7" } : {},
          );
        if (u.pathname.endsWith("/batch/read")) {
          if (o.batchMax && j.inputs.length > o.batchMax)
            return send(400, { message: `Batch limit is ${o.batchMax} inputs` });
          return send(200, {
            status: "COMPLETE",
            results: j.inputs.map((i) => all.find((c) => c.id === i.id)),
          });
        }
        const from = Number(u.searchParams.get("after") ?? 0),
          next = from + 100;
        return send(200, {
          results: all.slice(from, next).map(({ id, properties }) => ({ id, properties })),
          ...(next < all.length ? { paging: { next: { after: String(next) } } } : {}),
        });
      });
    });
    await new Promise<void>((r) => {
      server!.listen(0, "127.0.0.1", r);
    });
    const { port } = server.address() as { port: number };
    const waits: number[] = [];
    const opts: PullOptions = {
      token: "pat-secret-123",
      scoreProperty: "hubspotscore",
      outcomeProperty: "lifecyclestage",
      won: ["customer"],
      lost: ["disqualified"],
      days: 1,
      baseUrl: `http://127.0.0.1:${port}`,
      now: T0 + 400 * DAY,
      sleep: (ms) => {
        waits.push(ms);
        return Promise.resolve();
      },
    };
    return { opts, log, waits };
  }

  it("pages through everything and uses the score from day one, not the one raised by the sale", async () => {
    const { opts, log } = await start();
    const r = await pullHubSpot(opts);
    expect(r.dropped).toEqual({
      tooNew: 1,
      decidedAlready: 1,
      historyCut: 1,
      noCreateDate: 0,
      merged: 0,
      notReturned: 0,
    });
    expect(r.kept).toBe(227);
    expect(r.csv).not.toContain(",99,");
    expect(r.csv.split("\n")[1]).toBe("1,2026-01-01,0,Won,2026-01-21");
    expect(log.every((l) => l.auth === "Bearer pat-secret-123")).toBe(true);
    expect(new Set(log.map((l) => `${l.method} ${l.path}`))).toEqual(
      new Set(["GET /crm/objects/2026-09/contacts", "POST /crm/objects/2026-09/contacts/batch/read"]),
    );
  });
  it("waits as told on 429, backs off on 500, then succeeds", async () => {
    const { opts, waits } = await start({ fail: [429, 500, 503] });
    expect((await pullHubSpot(opts)).kept).toBe(227);
    expect(waits).toEqual([7000, 2000, 4000]);
  });
  it("halves the batch when HubSpot says it is too big", async () => {
    const { opts, log } = await start({ batchMax: 50 });
    expect((await pullHubSpot(opts)).kept).toBe(227);
    expect(
      Math.max(
        ...log
          .slice(2)
          .map((l) => l.size)
          .filter((_, i) => i > 0),
      ),
    ).toBeLessThanOrEqual(50);
  });
  it("never shows the token in an error", async () => {
    const { opts } = await start({ fail: [418] });
    await expect(pullHubSpot(opts)).rejects.toThrow(/^HubSpot answered 418: no luck with Bearer \[token\]$/);
  });
  it("gives up in plain words", async () => {
    const { opts } = await start({ fail: [500, 500, 500, 500, 500, 500] });
    await expect(pullHubSpot(opts)).rejects.toThrow("after 6 tries");
  });
  it("does not follow a redirect, so the token stays with HubSpot", async () => {
    const heard: (string | undefined)[] = [],
      listen = (s: Server) =>
        new Promise<string>((r) => {
          s.listen(0, "127.0.0.1", () => {
            r(`http://127.0.0.1:${(s.address() as { port: number }).port}`);
          });
        });
    const other = createServer((req, res) => {
      heard.push(req.headers.authorization);
      res.end(JSON.stringify({ results: [] }));
    });
    const to = await listen(other);
    server = createServer((_, res) => {
      res.writeHead(307, { location: to }).end();
    });
    const from = await listen(server);
    try {
      await expect(
        pullHubSpot({
          token: "t",
          scoreProperty: "s",
          outcomeProperty: "o",
          won: [],
          lost: [],
          days: 1,
          sleep: () => Promise.resolve(),
          baseUrl: from,
        }),
      ).rejects.toThrow("could not be reached");
      expect(heard).toEqual([]);
    } finally {
      other.close();
    }
  });
  it("passes --created-after on, and refuses one that is not a date", async () => {
    const { opts } = await start(),
      args = [
        "pull",
        "hubspot",
        "--score-property",
        "hubspotscore",
        "--lost",
        "disqualified",
        "--base-url",
        opts.baseUrl!,
      ];
    const all = await cli(args, { HUBSPOT_TOKEN: "x" }),
      some = await cli([...args, "--created-after", "2026-02-01"], { HUBSPOT_TOKEN: "x" });
    const dates = (r: { out: string }) =>
      r.out
        .trim()
        .split("\n")
        .slice(1)
        .map((l) => l.split(",")[1]!);
    expect(dates(all).some((d) => d < "2026-02-01")).toBe(true);
    expect(dates(some).length).toBeGreaterThan(50);
    expect(dates(some).every((d) => d >= "2026-02-01")).toBe(true);
    expect((await cli([...args, "--created-after", "soon"], { HUBSPOT_TOKEN: "x" })).err).toContain(
      "must be a date",
    );
  });
  it("will not send a token over plain http", async () => {
    await expect(
      pullHubSpot({
        token: "x",
        scoreProperty: "a",
        outcomeProperty: "b",
        won: [],
        lost: [],
        days: 1,
        baseUrl: "http://example.com",
      }),
    ).rejects.toThrow("https");
  });
});

describe("HubSpot pull, contacts it must not misjudge", () => {
  interface Fake {
    id: string;
    properties: Record<string, string>;
    propertiesWithHistory: Record<string, { value: string; timestamp: string }[]>;
  }
  const one = (
    id: number,
    created: number,
    stages: [string, number][],
    more: { props?: Record<string, string>; history?: Fake["propertiesWithHistory"] } = {},
  ): Fake => ({
    id: String(id),
    properties: { createdate: iso(created), ...more.props },
    propertiesWithHistory: {
      s: [v(String(id % 50), created)],
      stage: stages.map(([x, d]) => v(x, d)),
      ...more.history,
    },
  });
  const pull = (
    all: Fake[],
    o: Partial<PullOptions> = {},
    reply?: (ids: string[], call: number) => Response | null,
  ) => {
    let call = 0;
    const json = (x: unknown) => new Response(JSON.stringify(x));
    return pullHubSpot({
      token: "t",
      scoreProperty: "s",
      outcomeProperty: "stage",
      won: ["customer"],
      lost: ["disqualified"],
      days: 1,
      now: T0 + 200 * DAY,
      sleep: () => Promise.resolve(),
      ...o,
      fetch: ((_: string, init: { body?: string }) => {
        if (!init.body)
          return Promise.resolve(json({ results: all.map(({ id, properties }) => ({ id, properties })) }));
        const ids = (JSON.parse(init.body) as { inputs: { id: string }[] }).inputs.map((i) => i.id);
        return Promise.resolve(
          reply?.(ids, ++call) ?? json({ results: ids.map((i) => all.find((c) => c.id === i)) }),
        );
      }) as unknown as typeof fetch,
    });
  };
  const states = (csv: string) =>
    csv
      .trim()
      .split("\n")
      .slice(1)
      .map((l) => l.split(",")[3]!.split(" - ")[0]);

  it("marks a contact that is neither won nor lost as open, never as lost", async () => {
    const r = await pull([
      one(1, 150, [
        ["lead", 150],
        ["opportunity", 151],
      ]),
      one(2, 150, [
        ["lead", 150],
        ["disqualified", 160],
      ]),
      one(3, 150, [
        ["lead", 150],
        ["customer", 170],
      ]),
      one(4, 150, [
        ["lead", 150],
        ["disqualified", 160],
        ["lead", 170],
      ]),
    ]);
    expect(states(r.csv)).toEqual(["Open", "Lost", "Won", "Open"]);
    expect(r.open).toBe(2);
    expect(r.csv).toContain("2,2026-05-31,2,Lost - disqualified,2026-06-10");
  });
  it("counts a win that lasted a day even if it was undone later, and not one undone at once", async () => {
    const sec = 1 / 86400;
    const r = await pull([
      one(1, 150, [
        ["lead", 150],
        ["customer", 160],
        ["lead", 160 + 86 * sec],
      ]),
      one(2, 150, [
        ["lead", 150],
        ["customer", 160],
        ["other", 161],
      ]),
      one(3, 150, [
        ["lead", 150],
        ["customer", 160],
        ["lead", 160 + sec],
        ["customer", 170],
      ]),
      one(4, 150, [
        ["lead", 150],
        ["customer", 160],
        ["Customer", 160.5],
        ["lead", 161.2],
      ]),
      one(5, 150, [
        ["lead", 150],
        ["customer", 160],
        ["disqualified", 160 + sec],
      ]),
      one(6, 150, [
        ["lead", 150],
        ["customer", 199.9],
      ]),
    ]);
    expect(states(r.csv)).toEqual(["Open", "Won", "Won", "Won", "Lost", "Won"]);
    expect(r.csv).toContain("3,2026-05-31,3,Won,2026-06-20"); // dated from the win that lasted
  });
  it("keeps HubSpot's order when two changes carry the same time", async () => {
    // HubSpot sends the newest first, so here the blank came before the win and the loss.
    const at = (id: number, last: string) => ({
      ...one(id, 150, []),
      propertiesWithHistory: {
        ...one(id, 150, []).propertiesWithHistory,
        stage: [v(last, 160), v("", 160), v("lead", 150)],
      },
    });
    expect(states((await pull([at(1, "customer"), at(2, "disqualified")])).csv)).toEqual(["Won", "Lost"]);
  });
  it("stops at a property name HubSpot does not know, instead of calling every lead open", async () => {
    const all = Array.from({ length: 5 }, (_, i) =>
      one(i, 10, [
        ["lead", 10],
        ["customer", 40],
      ]),
    );
    await expect(pull(all, { outcomeProperty: "lifecycle_stage" })).rejects.toThrow(
      'No contact has a value for "lifecycle_stage". Check the spelling.',
    );
    await expect(pull(all, { include: ["hs_analytics_sorce"] })).rejects.toThrow('"hs_analytics_sorce"');
  });
  it("leaves out contacts created before the date given", async () => {
    const all = [one(1, 10, [["lead", 10]]), one(2, 50, [["lead", 50]]), one(3, 51, [["lead", 51]])];
    expect(
      (await pull(all, { createdAfter: T0 + 50 * DAY })).csv
        .trim()
        .split("\n")
        .slice(1)
        .map((l) => l[0]),
    ).toEqual(["2", "3"]);
  });
  it("writes a cell that looks like a formula as text", async () => {
    const values = ["=1+1", "+cmd|x", "@SUM(A1)", "-2+3", "-5", "plain"];
    const r = await pull(
      values.map((x, i) => one(i, 10, [["lead", 10]], { history: { note: [v(x, 10)] } })),
      { include: ["note"] },
    );
    expect(
      r.csv
        .trim()
        .split("\n")
        .slice(1)
        .map((l) => l.split(",")[5]),
    ).toEqual(["'=1+1", "'+cmd|x", "'@SUM(A1)", "'-2+3", "-5", "plain"]);
  });
  it("reads lost from another property when asked", async () => {
    const r = await pull(
      [one(1, 10, [["lead", 10]], { history: { hs_lead_status: [v("UNQUALIFIED", 20), v("NEW", 10)] } })],
      { lost: ["unqualified"], lostProperty: "hs_lead_status" },
    );
    expect(states(r.csv)).toEqual(["Lost"]);
    expect(r.csv).toContain("Lost - unqualified"); // the report has to know that this lead never was a fit
  });
  it("will not start without knowing what lost looks like", async () => {
    const r = await cli(["pull", "hubspot", "--score-property", "s", "--base-url", "http://127.0.0.1:9"], {
      HUBSPOT_TOKEN: "x",
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain("--lost");
  });
  it("treats early losses like early wins, so waiting longer does not favour losses", async () => {
    const all = Array.from({ length: 100 }, (_, i) =>
      one(i, 10, [
        ["lead", 10],
        [i % 2 ? "customer" : "disqualified", 11 + Math.floor(i / 2)],
      ]),
    );
    const r = await pull(all, { days: 30 });
    const s = states(r.csv);
    expect(s.filter((x) => x === "Won").length).toBe(s.filter((x) => x === "Lost").length);
    expect(r.dropped.decidedAlready).toBe(60);
  });
  it("leaves out an extra column whose past is often gone, and counts it", async () => {
    const all = Array.from({ length: 200 }, (_, i) =>
      one(
        i,
        10,
        [
          ["lead", 10],
          [i % 4 ? "disqualified" : "customer", 40],
        ],
        {
          history: {
            visits:
              i % 4
                ? [v("3", 10)]
                : Array.from({ length: HISTORY_LIMIT }, (_, k) => v(String(k), 15 + k / 10)),
          },
        },
      ),
    );
    const r = await pull(all, { include: ["visits"] });
    expect(r.unknown).toEqual([{ property: "visits", contacts: 50, leftOut: true }]);
    expect(r.csv.split("\n")[0]).not.toContain("visits");
  });
  it("tries again when an answer breaks off half way", async () => {
    const broken = {
      ok: true,
      status: 200,
      json: () => Promise.reject(new TypeError("terminated")),
    } as unknown as Response;
    expect(
      (await pull([one(1, 10, [["lead", 10]])], {}, (_, call) => (call === 1 ? broken : null))).kept,
    ).toBe(1);
    await expect(pull([one(1, 10, [["lead", 10]])], {}, () => broken)).rejects.toThrow("after 6 tries");
  });
  it("counts contacts HubSpot did not send back, and contacts made by a merge", async () => {
    const all = [
      one(1, 10, [["lead", 10]]),
      one(2, 10, [["lead", 10]]),
      one(3, 10, [["lead", 10]], { props: { hs_merged_object_ids: "77;78" } }),
    ];
    const r = await pull(
      all,
      {},
      (ids) =>
        new Response(JSON.stringify({ results: all.filter((c) => ids.includes(c.id) && c.id !== "2") }), {
          status: 207,
        }),
    );
    expect(r.kept).toBe(1);
    expect(r.dropped).toMatchObject({ notReturned: 1, merged: 1 });
  });
});

describe("questions the person has to answer", () => {
  const save = (text: string) => {
    const f = join(mkdtempSync(join(tmpdir(), "br-")), "x.csv");
    writeFileSync(f, text);
    return f;
  };
  const two = save(
    "Credit Rating,Score,Outcome\n" +
      Array.from(
        { length: 600 },
        (_, i) => `${300 + ((i * 37) % 501)},${((i * 7) % 70) + (i % 3 ? 0 : 30)},${i % 3 ? "Lost" : "Won"}`,
      ).join("\n"),
  );
  it("asks which column is the score, says how to answer, and accepts the answer", async () => {
    const r = await cli([two]);
    expect(r.code).toBe(3);
    expect(r.out).toContain("Which column is your lead score?");
    expect(r.out).toContain("--score and --outcome");
    const y = await cli([two, "--score", "Score"]);
    expect(y.code).toBe(0);
    expect(y.out).toContain('Read "Score" as the score');
    expect(y.out).toContain("--created and --closed");
  });
  it.each([
    ["Lead Score,Do Not Call\n1,1\n2,0", '--outcome "column name"'],
    ["Company,Outcome\nA,Won\nB,Lost", '--score "column name"'],
    ["Score,Outcome\n1,Won\n2,Won", '--lost "first value'],
    ["Score,Outcome\n1,Lost\n2,Lost", '--won "first value', "--outcome", "Outcome"],
  ])("names the option that helps: %j", async (text, flag, ...args) => {
    const r = await cli([save(text), ...args]);
    expect(r.code).toBe(1);
    expect(r.err).toContain(flag);
  });
});

describe("--lost-column", () => {
  const f = join(mkdtempSync(join(tmpdir(), "br-")), "hubspot.csv");
  // Contacts in progress score as high as customers.
  writeFileSync(
    f,
    "HubSpot Score,Became a Customer Date,Lead Status\n" +
      Array.from(
        { length: 600 },
        (_, i) =>
          `${((i * 37) % 60) + (i % 3 === 1 ? 0 : 30)},${i % 3 ? "" : "2026-02-03"},${i % 3 === 1 ? "NO_SHOW" : i % 2 ? "OPEN_DEAL" : "IN_PROGRESS"}`,
      ).join("\n"),
  );
  const json = async (...args: string[]) =>
    JSON.parse((await cli([f, "--json", ...args])).out) as {
      losses: number;
      columns: { lost: string | null };
      verdict: { kind: string };
    };
  it("answers the question about who was lost", async () => {
    const r = await cli([f]);
    expect(r.code).toBe(3);
    expect(r.out).toContain("Which leads were lost?");
    expect(r.out).toContain("--lost-column");
    expect(await json("--lost-column", "Lead Status", "--lost", "no_show")).toMatchObject({
      losses: 200,
      columns: { lost: "Lead Status" },
    });
    expect(await json("--lost-column", "lead status", "--lost", "no_show,in_progress")).toMatchObject({
      losses: 300,
    });
    const none = await json("--lost-column", "none");
    expect(none).toMatchObject({ losses: 400, columns: { lost: null } });
    expect(none.verdict.kind).not.toBe("unclear");
  });
  it("takes any date in a column of lost dates as a loss", async () => {
    const d = join(mkdtempSync(join(tmpdir(), "br-")), "dates.csv");
    const rows = Array.from({ length: 600 }, (_, i) => {
      const on = (yes: boolean) => (yes ? "2026-02-03" : "");
      return `${(i * 37) % 60},${on(i % 3 === 0)},${on(i % 3 === 1)}`;
    });
    writeFileSync(d, `Lead Score,Date Won,Ended\n${rows.join("\n")}`);
    const r = JSON.parse((await cli([d, "--json", "--lost-column", "Ended"])).out) as Report;
    expect(r).toMatchObject({ wins: 200, losses: 200, columns: { lost: "Ended" } });
  });
  it("asks for the values when none of them clearly means lost", async () => {
    const r = await cli([f, "--lost-column", "Became a Customer Date"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("mean lost, with --lost");
  });
});

describe("--won on its own", () => {
  const life = (name: string, stages: string[]) => {
    const f = join(mkdtempSync(join(tmpdir(), "br-")), name);
    writeFileSync(
      f,
      "lead_score,lifecycle_stage\n" +
        Array.from({ length: 400 }, (_, i) => `${(i * 37) % 101},${stages[i % stages.length]}`).join("\n"),
    );
    return f;
  };
  it("does not turn open stages into losses", async () => {
    const r = await cli([life("a.csv", ["customer", "lead", "opportunity"]), "--won", "customer"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("--lost");
  });
  it("accepts the only other value as lost", async () => {
    const r = JSON.parse(
      (
        await cli([
          life("b.csv", ["gold", "bronze"]),
          "--outcome",
          "lifecycle_stage",
          "--won",
          "gold",
          "--json",
        ])
      ).out,
    ) as { losses: number };
    expect(r.losses).toBe(200);
  });
});
