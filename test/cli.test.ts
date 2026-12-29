import { createServer, type Server } from "node:http";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HISTORY_LIMIT, pullHubSpot, valueAt, type PullOptions } from "../src/cli/hubspot.js";
import { run } from "../src/cli/main.js";

async function cli(args: string[], env: Record<string, string> = {}) {
  let out = "", err = "";
  const code = await run(args, { out: (s) => { out += s + "\n"; }, err: (s) => { err += s + "\n"; }, env, color: false });
  return { code, out, err };
}
const file = (n: string) => `demo/${n}-score.csv`;

describe("command line", () => {
  it("prints a verdict", async () => { const r = await cli([file("coin-flip")]); expect(r.code).toBe(0); expect(r.out).toContain("No better than a coin flip"); });
  it("labels demo data as invented", async () => { expect((await cli(["demo"])).out).toContain("Invented leads"); });
  it("fails a build below the limit, and accepts either scale", async () => {
    expect((await cli([file("coin-flip"), "--fail-under", "60"])).code).toBe(2);
    expect((await cli([file("working"), "--fail-under", "0.6"])).code).toBe(0);
  });
  it("does not count open leads as lost when only --won is given", async () => {
    const r = JSON.parse((await cli([file("working"), "--outcome", "status", "--won", "won", "--json"])).out) as { excluded: unknown[]; leads: number };
    expect(r.leads).toBe(1746); expect(r.excluded).toHaveLength(1);
  });
  it("prints JSON that parses, and nothing else", async () => { expect(JSON.parse((await cli([file("working"), "--json"])).out)).toMatchObject({ version: 1 }); });
  it("saves a report and a card", async () => {
    const d = mkdtempSync(join(tmpdir(), "br-"));
    await cli([file("working"), "--md", join(d, "r.md"), "--card", join(d, "c.svg")]);
    expect(readFileSync(join(d, "r.md"), "utf8")).toContain("## Win rate by score");
    expect(readFileSync(join(d, "c.svg"), "utf8")).toMatch(/^<svg/);
  });
  it.each([[["nope.csv"], "Could not read"], [[file("working"), "--score", "zzz"], "There is no column"], [[file("working"), "--fail-under", "abc"], "takes a number"], [["--wat"], "Unknown option"], [["pull", "hubspot"], "Set HUBSPOT_TOKEN"]])("explains %j", async (a, m) => {
    const r = await cli(a); expect(r.code).toBe(1); expect(r.err).toContain(m);
  });
});

const T0 = Date.UTC(2026, 0, 1), DAY = 864e5;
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
  afterEach(() => { server?.close(); });

  function contacts() {
    return Array.from({ length: 230 }, (_, i) => {
      const won = i % 10 === 0;
      const base = { id: String(i + 1), properties: { createdate: iso(i % 60) }, propertiesWithHistory: {
        hubspotscore: [...(won ? [v("99", i % 60 + 20)] : []), v(String(i % 50), i % 60)],
        lifecyclestage: [...(won ? [v("customer", i % 60 + 20)] : []), v("lead", i % 60)],
      } };
      if (i === 1) base.propertiesWithHistory.hubspotscore = Array.from({ length: HISTORY_LIMIT }, (_, k) => v(String(k), 90 + k / 100));
      if (i === 2) base.propertiesWithHistory.lifecyclestage = [v("customer", 2)];
      if (i === 3) base.properties.createdate = iso(399.5);
      return base;
    });
  }
  async function start(o: { batchMax?: number; fail?: number[] } = {}) {
    const all = contacts(), log: { path: string; auth: string | undefined; size: number; method: string }[] = [];
    const fail = [...(o.fail ?? [])];
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => { body += c; });
      req.on("end", () => {
        const u = new URL(req.url!, "http://x"), j = body ? (JSON.parse(body) as { inputs: { id: string }[] }) : { inputs: [] };
        log.push({ path: u.pathname, auth: req.headers.authorization, size: j.inputs.length, method: req.method! });
        const send = (s: number, x: unknown, h = {}) => { res.writeHead(s, { "content-type": "application/json", ...h }); res.end(JSON.stringify(x)); };
        const f = fail.shift();
        if (f) return send(f, { message: `no luck with ${req.headers.authorization}` }, f === 429 ? { "retry-after": "7" } : {});
        if (u.pathname.endsWith("/batch/read")) {
          if (o.batchMax && j.inputs.length > o.batchMax) return send(400, { message: `Batch limit is ${o.batchMax} inputs` });
          return send(200, { status: "COMPLETE", results: j.inputs.map((i) => all.find((c) => c.id === i.id)) });
        }
        const from = Number(u.searchParams.get("after") ?? 0), next = from + 100;
        return send(200, { results: all.slice(from, next).map(({ id, properties }) => ({ id, properties })), ...(next < all.length ? { paging: { next: { after: String(next) } } } : {}) });
      });
    });
    await new Promise<void>((r) => { server!.listen(0, "127.0.0.1", r); });
    const { port } = server.address() as { port: number };
    const waits: number[] = [];
    const opts: PullOptions = { token: "pat-secret-123", scoreProperty: "hubspotscore", outcomeProperty: "lifecyclestage", won: ["customer"], days: 1, baseUrl: `http://127.0.0.1:${port}`, now: T0 + 400 * DAY, sleep: (ms) => { waits.push(ms); return Promise.resolve(); } };
    return { opts, log, waits };
  }

  it("pages through everything and uses the score from day one, not the one raised by the sale", async () => {
    const { opts, log } = await start();
    const r = await pullHubSpot(opts);
    expect(r.dropped).toEqual({ tooNew: 1, decidedAlready: 1, historyCut: 1, noCreateDate: 0 });
    expect(r.kept).toBe(227);
    expect(r.csv).not.toContain(",99,");
    expect(r.csv.split("\n")[1]).toBe("1,2026-01-01,0,Yes,2026-01-21");
    expect(log.every((l) => l.auth === "Bearer pat-secret-123")).toBe(true);
    expect(new Set(log.map((l) => `${l.method} ${l.path}`))).toEqual(new Set(["GET /crm/v3/objects/contacts", "POST /crm/v3/objects/contacts/batch/read"]));
  });
  it("waits as told on 429, backs off on 500, then succeeds", async () => {
    const { opts, waits } = await start({ fail: [429, 500, 503] });
    expect((await pullHubSpot(opts)).kept).toBe(227);
    expect(waits).toEqual([7000, 2000, 4000]);
  });
  it("halves the batch when HubSpot says it is too big", async () => {
    const { opts, log } = await start({ batchMax: 50 });
    expect((await pullHubSpot(opts)).kept).toBe(227);
    expect(Math.max(...log.slice(2).map((l) => l.size).filter((_, i) => i > 0))).toBeLessThanOrEqual(50);
  });
  it("never shows the token in an error", async () => {
    const { opts } = await start({ fail: [418] });
    await expect(pullHubSpot(opts)).rejects.toThrow(/^HubSpot answered 418: no luck with Bearer \[token\]$/);
  });
  it("gives up in plain words", async () => {
    const { opts } = await start({ fail: [500, 500, 500, 500, 500, 500] });
    await expect(pullHubSpot(opts)).rejects.toThrow("after 6 tries");
  });
  it("will not send a token over plain http", async () => {
    await expect(pullHubSpot({ token: "x", scoreProperty: "a", outcomeProperty: "b", won: [], days: 1, baseUrl: "http://example.com" })).rejects.toThrow("https");
  });
});
