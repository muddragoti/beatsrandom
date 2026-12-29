/**
 * Rebuilds each contact's score as it stood a set number of days after creation, from HubSpot's property history.
 * A score read today has often been raised by the sale itself, which makes any score look brilliant.
 * Read only: this file sends GET requests and one batch read, never a write.
 */
export interface PullOptions {
  token: string;
  scoreProperty: string;
  outcomeProperty: string;
  won: string[];
  days: number;
  include?: string[];
  createdAfter?: number;
  baseUrl?: string;
  now?: number;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  onProgress?: (read: number) => void;
}

export interface PullResult {
  csv: string;
  kept: number;
  dropped: { tooNew: number; decidedAlready: number; historyCut: number; noCreateDate: number };
}

interface Version { value: string; timestamp: string }
interface Contact { id: string; createdAt?: string; properties?: Record<string, string | null>; propertiesWithHistory?: Record<string, Version[]> }

/** HubSpot keeps a limited number of past values per contact property. At this length the oldest may be missing. */
export const HISTORY_LIMIT = 45;
const DAY = 86_400_000;

export class PullError extends Error {}

export type AsOf = { known: true; value: string } | { known: false };

/** The value a property held at `when`. Unknown, never guessed, if history may have been cut before then. */
export function valueAt(history: Version[] | undefined, when: number): AsOf {
  const h = (history ?? []).map((v) => ({ value: v.value ?? "", t: Date.parse(v.timestamp) })).filter((v) => !Number.isNaN(v.t)).sort((a, b) => b.t - a.t);
  const hit = h.find((v) => v.t <= when);
  if (hit) return { known: true, value: hit.value };
  return h.length >= HISTORY_LIMIT ? { known: false } : { known: true, value: "" };
}

function checkedBase(url: string): string {
  const u = new URL(url);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  if (u.protocol !== "https:" && !local) throw new PullError("The base URL must use https, because your token is sent to it.");
  return u.origin;
}

async function request(o: PullOptions, path: string, body?: unknown): Promise<unknown> {
  const f = o.fetch ?? fetch, sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => { setTimeout(r, ms); }));
  const url = checkedBase(o.baseUrl ?? "https://api.hubapi.com") + path;
  for (let attempt = 0; ; attempt++) {
    let res: Response | null = null;
    try {
      res = await f(url, {
        method: body ? "POST" : "GET", redirect: "error", signal: AbortSignal.timeout(30_000),
        headers: { authorization: `Bearer ${o.token}`, ...(body ? { "content-type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch {
      if (attempt >= 5) throw new PullError("HubSpot could not be reached after 6 tries. Check your connection and try again.");
    }
    if (res?.ok) return res.json();
    if (res && res.status !== 429 && res.status < 500) {
      if (res.status === 401) throw new PullError("HubSpot rejected the token. Check HUBSPOT_TOKEN.");
      if (res.status === 403) throw new PullError("The token is missing a permission. It needs crm.objects.contacts.read.");
      const detail = ((await res.json().catch(() => ({}))) as { message?: string }).message ?? "no detail given";
      throw Object.assign(new PullError(`HubSpot answered ${res.status}: ${detail.replaceAll(o.token, "[token]").slice(0, 300)}`), { status: res.status });
    }
    if (attempt >= 5) throw new PullError(`HubSpot kept answering ${res?.status} after 6 tries. Wait a few minutes and try again.`);
    const wait = Number(res?.headers.get("retry-after"));
    await sleep(wait > 0 ? Math.min(wait, 60) * 1000 : 1000 * 2 ** attempt);
  }
}

const quote = (s: string): string => {
  const safe = /^[=+\-@\t]/.test(s) && Number.isNaN(Number(s)) ? `'${s}` : s; // stops spreadsheets running it as a formula
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export async function pullHubSpot(o: PullOptions): Promise<PullResult> {
  const now = o.now ?? Date.now();
  const extra = o.include ?? [];
  const history = [...new Set([o.scoreProperty, o.outcomeProperty, ...extra])];
  const won = new Set(o.won.map((v) => v.trim().toLowerCase()));
  const dropped = { tooNew: 0, decidedAlready: 0, historyCut: 0, noCreateDate: 0 };
  const lines = [["contact_id", "created_date", "score", "won", "won_date", ...extra].map(quote).join(",")];
  let size = 100, seen = 0;

  const readBatch = async (ids: string[]): Promise<Contact[]> => {
    const out: Contact[] = [];
    for (let i = 0; i < ids.length;) {
      const inputs = ids.slice(i, i + size).map((id) => ({ id }));
      try {
        const page = (await request(o, "/crm/v3/objects/contacts/batch/read", { inputs, properties: ["createdate"], propertiesWithHistory: history })) as { results: Contact[] };
        out.push(...page.results);
        i += inputs.length;
      } catch (e) {
        // Reads with history may allow fewer records at once. Halve and carry on.
        if ((e as { status?: number }).status === 400 && size > 25 && /limit|maximum|inputs|too many/i.test((e as Error).message)) { size = Math.floor(size / 2); continue; }
        throw e;
      }
    }
    return out;
  };

  let after: string | undefined;
  do {
    const q = new URLSearchParams({ limit: "100", properties: "createdate", ...(after ? { after } : {}) });
    const page = (await request(o, `/crm/v3/objects/contacts?${q}`)) as { results: Contact[]; paging?: { next?: { after?: string } } };
    const wanted: string[] = [];
    for (const c of page.results) {
      const created = Date.parse(c.properties?.createdate ?? c.createdAt ?? "");
      if (Number.isNaN(created)) { dropped.noCreateDate++; continue; }
      if (o.createdAfter && created < o.createdAfter) continue;
      if (created + o.days * DAY > now) { dropped.tooNew++; continue; }
      wanted.push(c.id);
    }
    for (const c of await readBatch(wanted)) {
      const created = Date.parse(c.properties?.createdate ?? c.createdAt ?? "");
      const when = created + o.days * DAY;
      const h = c.propertiesWithHistory ?? {};
      const outcomes = (h[o.outcomeProperty] ?? []).map((v) => ({ won: won.has((v.value ?? "").trim().toLowerCase()), t: Date.parse(v.timestamp) })).sort((a, b) => a.t - b.t);
      const firstWin = outcomes.find((v) => v.won);
      if (firstWin && firstWin.t <= when) { dropped.decidedAlready++; continue; }
      const outcomeCut = !firstWin && outcomes.length >= HISTORY_LIMIT;
      const score = valueAt(h[o.scoreProperty], when);
      const others = extra.map((p) => valueAt(h[p], when));
      if (!score.known || outcomeCut) { dropped.historyCut++; continue; }
      lines.push([
        c.id, new Date(created).toISOString().slice(0, 10), score.value, firstWin ? "Yes" : "No", firstWin ? new Date(firstWin.t).toISOString().slice(0, 10) : "",
        ...others.map((v) => (v.known ? v.value : "")),
      ].map(quote).join(","));
    }
    seen += page.results.length;
    o.onProgress?.(seen);
    after = page.paging?.next?.after;
  } while (after);

  return { csv: lines.join("\n") + "\n", kept: lines.length - 1, dropped };
}
