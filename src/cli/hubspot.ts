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
  /** Values that mean lost. A contact with neither a won nor a lost value is written as "Open". */
  lost: string[];
  /** Where the lost values live, when that is not the outcome property. */
  lostProperty?: string;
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
  open: number;
  dropped: {
    tooNew: number;
    decidedAlready: number;
    historyCut: number;
    noCreateDate: number;
    merged: number;
    notReturned: number;
  };
  /** Extra properties whose value on the day is gone for some contacts. */
  unknown: { property: string; contacts: number; leftOut: boolean }[];
}

interface Version {
  value: string;
  timestamp: string;
}
interface Contact {
  id: string;
  createdAt?: string;
  properties?: Record<string, string | null>;
  propertiesWithHistory?: Record<string, Version[]>;
}

/**
 * HubSpot keeps up to 45 past values per contact property. At this length the oldest may be missing.
 * https://knowledge.hubspot.com/properties/export-property-history
 */
export const HISTORY_LIMIT = 45;
/** An extra column is left out when its past value is gone for more than this share of contacts. A judgement call. */
const MANY_UNKNOWN = 0.05;
const DAY = 86_400_000;
/** HubSpot supports each dated version of its API for 18 months. The numbered ones, such as v3, end in 2027. */
const CONTACTS = "/crm/objects/2026-09/contacts";
/** A win undone sooner than this was a slip of the hand. One that lasted counts, even if the customer left later. A judgement call. */
const WIN_HOLDS = DAY;

export class PullError extends Error {}

export type AsOf = { known: true; value: string } | { known: false };

/** The value a property held at `when`. Unknown, never guessed, if history may have been cut before then. */
export function valueAt(history: Version[] | undefined, when: number): AsOf {
  const h = (history ?? [])
    .map((v) => ({ value: v.value ?? "", t: Date.parse(v.timestamp) }))
    .filter((v) => !Number.isNaN(v.t))
    .sort((a, b) => b.t - a.t);
  const hit = h.find((v) => v.t <= when);
  if (hit) return { known: true, value: hit.value };
  return h.length >= HISTORY_LIMIT ? { known: false } : { known: true, value: "" };
}

function checkedBase(url: string): string {
  const u = new URL(url);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  if (u.protocol !== "https:" && !local)
    throw new PullError("The base URL must use https, because your token is sent to it.");
  return u.origin;
}

async function request(o: PullOptions, path: string, body?: unknown): Promise<unknown> {
  const f = o.fetch ?? fetch,
    sleep =
      o.sleep ??
      ((ms: number) =>
        new Promise<void>((r) => {
          setTimeout(r, ms);
        }));
  const url = checkedBase(o.baseUrl ?? "https://api.hubapi.com") + path;
  for (let attempt = 0; ; attempt++) {
    let res: Response | null = null;
    try {
      res = await f(url, {
        method: body ? "POST" : "GET",
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
        headers: {
          authorization: `Bearer ${o.token}`,
          ...(body ? { "content-type": "application/json" } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (res.ok) return await res.json(); // inside the try, because an answer can break off half way
    } catch {
      if (attempt >= 5)
        throw new PullError(
          "HubSpot could not be reached, or its answer broke off, after 6 tries. Check your connection and try again.",
        );
    }
    if (res && !res.ok && res.status !== 429 && res.status < 500) {
      if (res.status === 401) throw new PullError("HubSpot rejected the token. Check HUBSPOT_TOKEN.");
      if (res.status === 403)
        throw new PullError("The token is missing a permission. It needs crm.objects.contacts.read.");
      const detail =
        ((await res.json().catch(() => ({}))) as { message?: string }).message ?? "no detail given";
      throw Object.assign(
        new PullError(
          `HubSpot answered ${res.status}: ${detail.replaceAll(o.token, "[token]").slice(0, 300)}`,
        ),
        { status: res.status },
      );
    }
    if (res && !res.ok && attempt >= 5)
      throw new PullError(
        `HubSpot kept answering ${res.status} after 6 tries. Wait a few minutes and try again.`,
      );
    const wait = res && !res.ok ? Number(res.headers.get("retry-after")) : 0;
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
  const lostProperty = o.lostProperty ?? o.outcomeProperty;
  const history = [...new Set([o.scoreProperty, o.outcomeProperty, lostProperty, ...extra])];
  const among = (list: string[]) => {
    const s = new Set(list.map((v) => v.trim().toLowerCase()));
    return (value: string | undefined) => s.has((value ?? "").trim().toLowerCase());
  };
  const isWon = among(o.won),
    isLost = among(o.lost);
  const dropped = { tooNew: 0, decidedAlready: 0, historyCut: 0, noCreateDate: 0, merged: 0, notReturned: 0 };
  const rows: { cells: string[]; others: AsOf[] }[] = [];
  const filled = new Set<string>(); // properties that at least one contact has a value for
  const date = (t: number) => new Date(t).toISOString().slice(0, 10);
  let size = 100,
    seen = 0,
    open = 0;

  const readBatch = async (ids: string[]): Promise<Contact[]> => {
    const out: Contact[] = [];
    for (let i = 0; i < ids.length;) {
      const inputs = ids.slice(i, i + size).map((id) => ({ id }));
      try {
        const page = (await request(o, `${CONTACTS}/batch/read`, {
          inputs,
          properties: ["createdate", "hs_merged_object_ids"],
          propertiesWithHistory: history,
        })) as { results: Contact[] };
        out.push(...page.results);
        i += inputs.length;
      } catch (e) {
        // Reads with history may allow fewer records at once. Halve and carry on.
        if (
          (e as { status?: number }).status === 400 &&
          size > 25 &&
          /limit|maximum|inputs|too many/i.test((e as Error).message)
        ) {
          size = Math.floor(size / 2);
          continue;
        }
        throw e;
      }
    }
    return out;
  };

  let after: string | undefined;
  do {
    const q = new URLSearchParams({ limit: "100", properties: "createdate", ...(after ? { after } : {}) });
    const page = (await request(o, `${CONTACTS}?${q}`)) as {
      results: Contact[];
      paging?: { next?: { after?: string } };
    };
    const wanted: string[] = [];
    for (const c of page.results) {
      const created = Date.parse(c.properties?.createdate ?? c.createdAt ?? "");
      if (Number.isNaN(created)) {
        dropped.noCreateDate++;
        continue;
      }
      if (o.createdAfter && created < o.createdAfter) continue;
      if (created + o.days * DAY > now) {
        dropped.tooNew++;
        continue;
      }
      wanted.push(c.id);
    }
    const got = new Map((await readBatch(wanted)).filter(Boolean).map((c) => [c.id, c]));
    for (const id of wanted) {
      const c = got.get(id);
      if (!c) {
        dropped.notReturned++;
        continue;
      }
      for (const p of history) if (c.propertiesWithHistory?.[p]?.some((v) => v.value)) filled.add(p);
      // A merge joins the histories of two contacts, so the score on a past day could belong to either.
      if (c.properties?.hs_merged_object_ids) {
        dropped.merged++;
        continue;
      }
      const created = Date.parse(c.properties?.createdate ?? c.createdAt ?? "");
      const when = created + o.days * DAY;
      const h = c.propertiesWithHistory ?? {};
      const past = (name: string) =>
        (h[name] ?? [])
          .map((v) => ({ value: v.value ?? "", t: Date.parse(v.timestamp) }))
          .filter((v) => !Number.isNaN(v.t))
          .reverse()
          .sort((x, y) => x.t - y.t);
      const wins = past(o.outcomeProperty);
      const firstWin = wins.find(
        (v, i) =>
          isWon(v.value) && (wins.slice(i).find((x) => !isWon(x.value))?.t ?? Infinity) - v.t >= WIN_HOLDS,
      );
      const outcome = valueAt(h[o.outcomeProperty], when),
        lost = valueAt(h[lostProperty], when),
        score = valueAt(h[o.scoreProperty], when);
      // Won or lost by that day: the same rule for both, or a longer wait would drop wins and keep losses.
      if ((firstWin && firstWin.t <= when) || (lost.known && isLost(lost.value))) {
        dropped.decidedAlready++;
        continue;
      }
      if (!score.known || !outcome.known || !lost.known) {
        dropped.historyCut++;
        continue;
      }
      const stages = past(lostProperty);
      let lostSince: number | null = null; // start of the latest unbroken run of lost values, if it is lost now
      for (const v of stages) lostSince = isLost(v.value) ? (lostSince ?? v.t) : null;
      // The word stays, because a lead marked "unqualified" is a different kind of loss from one that chose a competitor.
      const word = stages.at(-1)?.value.trim().toLowerCase().replace(/_/g, " "),
        state = firstWin ? "Won" : lostSince !== null ? `Lost - ${word}` : "Open";
      if (state === "Open") open++;
      const closed = firstWin?.t ?? lostSince;
      rows.push({
        cells: [id, date(created), score.value, state, closed === null ? "" : date(closed)],
        others: extra.map((p) => valueAt(h[p], when)),
      });
    }
    seen += page.results.length;
    o.onProgress?.(seen);
    after = page.paging?.next?.after;
  } while (after);

  // HubSpot does not object to a name it does not know. It just sends nothing, and then every contact would look open.
  const empty = history.filter((p) => !filled.has(p));
  if (rows.length && empty.length)
    throw new PullError(
      `No contact has a value for ${empty.map((p) => `"${p}"`).join(" or ")}. Check the spelling. HubSpot needs the internal name, such as hs_lead_status, not the label.`,
    );

  // Busy contacts lose their oldest values first, and won ones are busy. Many blanks would then give the outcome away.
  const unknown = extra.map((property, k) => {
    const contacts = rows.filter((r) => !r.others[k]!.known).length;
    return { property, contacts, leftOut: contacts > rows.length * MANY_UNKNOWN };
  });
  const columns = extra.map((_, k) => k).filter((k) => !unknown[k]!.leftOut);
  const lines = [
    ["contact_id", "created_date", "score", "outcome", "closed_date", ...columns.map((k) => extra[k]!)],
    ...rows.map((r) => [
      ...r.cells,
      ...columns.map((k) => {
        const v = r.others[k]!;
        return v.known ? v.value : "";
      }),
    ]),
  ];
  return {
    csv: lines.map((l) => l.map(quote).join(",")).join("\n") + "\n",
    kept: rows.length,
    open,
    dropped,
    unknown: unknown.filter((u) => u.contacts > 0),
  };
}
