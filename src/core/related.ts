import type { Table } from "./types.js";
import type { Company, Effort, Tries } from "./select.js";
import { columnValues } from "./columns.js";
import { dateShare, isBlank, parseNumber } from "./values.js";

const words = (header: string) =>
  header
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[^a-zA-Z]+/g, " ")
    .toLowerCase()
    .trim();

const COMPANY =
    /^((associated|primary|parent|lead|contact|person|deal|organi[sz]ation|client) )*(company|account|organi[sz]ation|employer|business|domain|website)( (name|id|ids|domain|domain name|record id|website|url))*$/,
  FIRM = /^((firm|client)( (name|id))?|customer (name|id|account))$/,
  /** Names that could also hold a yes or no, a plan or a kind of business. */
  VAGUE = /^(.* )?(business|account|client|domain|website|organi[sz]ation|employer)$/,
  EMAIL = /(^| )(e ?mail)( address)?$/,
  /** The address of a colleague or of somebody who sent the lead, not of the lead. */
  OTHERS =
    /(^| )(owner|rep|sales|seller|assigned|assignee|created|creator|manager|sdr|bdr|ae|from|sender|referr(er|al)|referred|introducer|sponsor|invited)( |$)/,
  /** Somebody in between, or the customer of a company that sells through them. Used when there is nothing else. */
  BETWEEN = /(^| )(partner|agency|reseller|broker)( |$)/,
  /** What may stand before the word when it is the lead's own address at work. */
  OWN =
    /^((work|business|company|corporate|lead|contact|customer|prospect|primary|professional|person) )*e ?mail( address)?$/;
/** Written where nobody knew the company, or where there is none. These leads have nothing to do with each other. */
const NO_COMPANY =
  /^(no company|not applicable|(independent )?(agent|realtor|broker)|sole (proprietor|trader)|unknown|none|other|individual|private|personal|self|self[- ]?employed|freelance(r)?|consultant|consulting|independent|contractor|retired|unemployed|student|test|tbd|tba|n\/?a|home|\[?not provided\]?|not (known|given|provided|set))$/;
/** Addresses here say nothing about where somebody works. */
const PERSONAL =
    /^(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|icloud|me|mac|aol|proton|protonmail|pm|gmx|web|mail|zoho|yandex|qq|163|126|naver|hey|fastmail|rediffmail|inbox)\./,
  /** Internet providers that hand out addresses. */
  PROVIDER =
    /^(att\.net|comcast\.net|verizon\.net|sbcglobal\.net|bellsouth\.net|cox\.net|charter\.net|earthlink\.net|optonline\.net|rogers\.com|shaw\.ca|telus\.net|sympatico\.ca|btinternet\.com|virginmedia\.com|ntlworld\.com|sky\.com|talktalk\.net|t-online\.de|freenet\.de|arcor\.de|orange\.fr|wanadoo\.fr|free\.fr|laposte\.net|sfr\.fr|libero\.it|virgilio\.it|tiscali\.it|telefonica\.net|telenet\.be|skynet\.be|ziggo\.nl|kpnmail\.nl|planet\.nl|home\.nl|bluewin\.ch|bigpond\.com|bigpond\.net\.au|optusnet\.com\.au|rambler\.ru|bk\.ru|uol\.com\.br|bol\.com\.br|terra\.com\.br)$/;
/** A name found at this many email domains is no company but a word such as "Consultant". A domain with this many names is a provider. */
const SCATTERED = 5;
/** The part of an address that names its owner: "acme" for acme.com and for acme.co.uk. */
const owner = (domain: string): string => {
  const parts = domain.split(".").slice(0, -1);
  if (parts.length > 1 && /^(com?|org|net|gov|ac|edu)$/.test(parts.at(-1)!)) parts.pop();
  return parts.at(-1) ?? domain;
};
/** The first word of a name, by which "Acme UK" and "Acme Germany" are the same. */
const firstWord = (name: string): string => name.replace(/^the /, "").split(/[^\p{L}\p{N}]+/u)[0] || name;
/** True when an address looks like the name: firm.com or ge.com for "Firm UK" or "General Electric Spain". Shorter words match by chance. */
const alike = (domain: string, name: string): boolean => {
  const a = owner(domain),
    b = firstWord(name),
    initials = name
      .split(/[^\p{L}\p{N}]+/u)
      .map((w) => w[0] ?? "")
      .join("");
  return (
    (Math.min(a.length, b.length) >= 3 && (a.startsWith(b) || b.startsWith(a))) ||
    (a.length >= 2 && initials.startsWith(a))
  );
};
/** What different people leave out or add when they write the same name. */
const plain = (name: string) =>
  name
    .replace(/[.,]/g, "")
    .replace(/\s+(inc|llc|ltd|limited|corp|corporation|co|gmbh|ag|sa|bv|plc|srl|pty ltd)$/, "")
    .trim();
/** With fewer values than this, a column with a vague name more likely holds a size, a region or a plan. */
const COMPANIES = 10;
/** The lead's own address at work comes first, unless it is this much rarer than another address. A judgement call. */
const RARER = 4;

/**
 * Finds which leads belong to one company. Colleagues tend to be won or lost together, so ten of them tell less than ten
 * strangers do. A lead without a company stands alone.
 *
 * The company name decides. The email domain is used where the name was left blank, and to join two spellings of one name. It never
 * joins further than that: if A shares a name with B, and B shares a domain with C, a whole file could end up as one company.
 *
 * A person can name the column instead, which then decides alone, or say with -1 that there is none.
 */
export function companies(t: Table, chosen?: number): Company | null {
  if (chosen === -1) return null;
  const names = t.headers.map(words),
    read = (c: number, key: (v: string) => string) => {
      const keys = t.rows.map((r) => (isBlank(r[c] ?? "") ? "" : key(r[c]!.trim().toLowerCase()))),
        filled = keys.filter((k) => k !== "").length,
        different = new Set(keys.filter((k) => k !== "")).size;
      return { name: t.headers[c]!, keys, filled, different, vague: VAGUE.test(names[c]!) };
    };
  const nobody = (v: string) => NO_COMPANY.test(v) || PERSONAL.test(v) || PROVIDER.test(v);
  const mail = (c: number) =>
      read(c, (v) => {
        const domain = v.split("@")[1] ?? "";
        return PERSONAL.test(domain) || PROVIDER.test(domain) ? "" : domain;
      }),
    isMail = (n: string) => EMAIL.test(n) && !OTHERS.test(n),
    // A person can choose a column whatever its name. Then what it holds says whether these are addresses.
    cells = chosen === undefined ? [] : t.rows.map((r) => r[chosen] ?? "").filter((v) => !isBlank(v)),
    addresses = cells.filter((v) => /\S@\S/.test(v)).length > cells.length / 4,
    is = (c: number, n: string) =>
      chosen === undefined ? COMPANY.test(n) || FIRM.test(n) : c === chosen && !addresses;
  const named = names
    .flatMap((n, c) => (is(c, n) ? [read(c, (v) => (nobody(v) ? "" : plain(v)))] : []))
    .filter((x) => x.different >= (x.vague && chosen === undefined ? COMPANIES : 2) && x.different < x.filled)
    .sort((a, b) => b.filled - a.filled)[0];
  // A second address, such as a private one, may stand first and say nothing about a company.
  const emails = names
      .flatMap((n, c) =>
        (chosen === undefined ? isMail(n) : c === chosen && addresses)
          ? [{ ...mail(c), own: OWN.test(n), between: BETWEEN.test(n) }]
          : [],
      )
      .filter((x) => x.different >= (chosen === undefined ? COMPANIES : 2))
      .sort((a, b) => b.filled - a.filled),
    direct = emails.filter((x) => !x.between),
    email =
      direct.find((x) => x.own && x.filled * RARER >= direct[0]!.filled) ??
      direct[0] ??
      (named ? undefined : emails[0]);
  const used = [named, email].filter((x) => !!x);
  if (!used.length) return null;

  const blank = t.rows.map(() => ""),
    called = named?.keys ?? blank,
    domain = email?.keys ?? blank,
    domainsOf = tallied(called, domain),
    // A company can have an address in each country and a name for each office. Those that look alike count as one here.
    ownersOf = tallied(called, domain, (name, d) => (alike(d, name) ? "" : owner(d))),
    namesOf = tallied(domain, called, (d, name) => (alike(d, name) ? "" : name));
  const provider = (d: string) => scattered(namesOf.get(d));
  const keyOf = (name: string, d: string): string => {
    const at = domainsOf.get(name);
    if (name && !scattered(ownersOf.get(name))) {
      const usual = at && most(at);
      return usual && !provider(usual) ? `@${usual}` : name;
    }
    return d && !provider(d) ? `@${d}` : "";
  };
  const first = new Map<string, number>(),
    ids = Int32Array.from(t.rows, (_, i) => {
      const k = keyOf(called[i]!, domain[i]!);
      if (!k) return i;
      if (!first.has(k)) first.set(k, i);
      return first.get(k)!;
    });
  if (new Set(ids).size === ids.length) return null;
  return { name: used.sort((a, b) => b.filled - a.filled)[0]!.name, ids };
}

/** A column that may hold the lead's company, or a few names of your own. With so few values it is not taken for the first. */
export function perhapsCompany(t: Table): { name: string; different: number } | null {
  for (const [c, h] of t.headers.entries()) {
    if (!/^(.* )?(organi[sz]ation|employer|account)$/.test(words(h)) || !COMPANY.test(words(h))) continue;
    const different = new Set(t.rows.map((r) => r[c]!.trim().toLowerCase()).filter((v) => !isBlank(v))).size;
    if (different > 1 && different < COMPANIES) return { name: h, different };
  }
  return null;
}

/** True for a column that would show which leads belong together, or how much work each one got, going by its name. */
export const tellsMore = (t: Table, column: number): boolean => {
  const n = words(t.headers[column]!.replace(/1$/, " one")),
    company = (h: string) => COMPANY.test(h) || FIRM.test(h) || (EMAIL.test(h) && !OTHERS.test(h));
  if ([EARLY_EFFORT, ...EFFORT].some((name) => name.test(n))) return true;
  return company(n) && !t.headers.some((h) => !t.unsolved?.includes(h) && company(words(h)));
};

type Tally = Map<string, number>;
/** How often each value of `b`, as `by` puts it, stands beside each value of `a`. Blanks do not count. */
function tallied(a: string[], b: string[], by = (_: string, y: string) => y): Map<string, Tally> {
  const out = new Map<string, Tally>();
  a.forEach((x, i) => {
    const y = b[i]!;
    if (!x || !y) return;
    const m = out.get(x) ?? new Map<string, number>();
    const k = by(x, y);
    m.set(k, (m.get(k) ?? 0) + 1);
    out.set(x, m);
  });
  return out;
}
const most = (m: Tally): string => [...m].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
/** True when many different values stand beside this one, and none of them half of the time. */
const scattered = (m: Tally | undefined): boolean => {
  if (!m || m.size < SCATTERED) return false;
  const all = [...m.values()];
  return Math.max(...all) < all.reduce((a, b) => a + b, 0) / 2;
};

const EFFORT = [
  /^(number of |num |total |no of )?(outbound |phone |sales )?(calls?|dials?|call attempts|contact attempts|attempts)( made| logged| count| attempts)?$/,
  /^(number of |num |total )?times (contacted|called)$/,
  /^(number of |num |total )?(sales )?(activities|touches|touchpoints|emails sent)( count| logged)?$/,
  /^(first|last|latest) (contacted|called|call|call date|contact|contact date|contacted date|outreach|outreach date|activity|activity date|sales activity date)$/,
  /^(contacted|called|worked|was contacted|was called)$/,
];

/** Calls counted over the same first days for every lead, such as "Calls in first week" or "Calls within 7 days". */
const EARLY_EFFORT =
  /^((number of |num |total )?(outbound |phone |sales )?(calls?|dials?|attempts|(call|contact) attempts|touches|activities)( made| logged)? ((in |during )?(the )?first (weeks?|month|days?|hours?)|within (the )?(first )?(a )?(weeks?|month|days?|hours?)|(in|during) (week|month|day) one)|first (weeks?|month|days?|hours?) (calls|dials|touches|attempts|activities))$/;

/** Calls of a longer stretch than this are no longer the first ones. By then a deal that goes well has had more of them. */
const FIRST_DAYS = 14;
const DAYS_IN: Record<string, number> = { hour: 1 / 24, day: 1, week: 7, month: 30 };
/** How many days a header such as "Calls within 7 days" counts. */
function daysIn(header: string): number {
  const m = /(\d+)?[\s_-]*(hour|day|week|month)/i.exec(header);
  return m ? Number(m[1] ?? 1) * DAYS_IN[m[2]!.toLowerCase()]! : Infinity;
}

/** Finds the column that counts how often each lead was called. One that stops counting after the first days comes first. */
export function tries(t: Table, not: number[]): Tries | null {
  const names = t.headers.map((h) => words(h.replace(/1$/, " one")));
  for (const name of [EARLY_EFFORT, ...EFFORT.slice(0, 3)])
    for (const [column, n] of names.entries()) {
      if (not.includes(column) || !name.test(n)) continue;
      const cells = columnValues(t, column),
        days = daysIn(t.headers[column]!),
        values = Float64Array.from(cells, (v) => (isBlank(v) ? NaN : parseNumber(v))),
        filled = cells.filter((v) => !isBlank(v)).length,
        read = values.filter((v) => !Number.isNaN(v));
      if (read.length === filled && filled >= cells.length / 2 && new Set(read).size > 1)
        return { column, values, firstDays: name === EARLY_EFFORT && days <= FIRST_DAYS ? days : null };
    }
  return null;
}

/** What marketing and sales tools keep counting for as long as somebody works a lead. */
const GROWS =
    /(^| )(page ?views?|pages? (viewed|visited)|(web |site |website )?(visits|sessions)|clicks|clicked|opens|opened|open rate|replies|replied|bounced|activity|activities|engagements?|meetings?|calls?|dials?|touches|touchpoints?|times contacted|attempts|notes|tasks|tickets|emails? (sent|delivered)|last(?! name)|latest|recent|(days|time) (in|to|since|open)|modified|updated)( |$)/,
  EARLY = /(^| )(first|initial|original|on arrival|at (creation|arrival|signup|sign up)|day (one|1))( |$)/;

/**
 * True for a column whose value goes on changing after the lead arrived. Won leads are worked longest, so in a later export
 * they have more of everything. Newer leads show the same, so testing on those does not give it away.
 */
export const keepsGrowing = (header: string): boolean => {
  const n = words(header.replace(/1/g, " one "));
  return GROWS.test(n) && !EARLY.test(n);
};

/** Finds the column that shows whether anybody ever called a lead: a count, a date, or a yes or no. */
export function effort(t: Table, not: number[]): Effort | null {
  const names = t.headers.map(words);
  for (const name of EFFORT)
    for (const [column, n] of names.entries()) {
      if (not.includes(column) || !name.test(n)) continue;
      const cells = columnValues(t, column),
        filled = cells.filter((v) => !isBlank(v)),
        date = filled.length > 0 && dateShare(filled) > 0.8;
      const nothing = (v: string) =>
        isBlank(v) || /^(no|n|false|never)$/i.test(v.trim()) || parseNumber(v) === 0;
      if (
        !date &&
        !filled.every(
          (v) => !Number.isNaN(parseNumber(v)) || /^(yes|no|y|n|true|false|never)$/i.test(v.trim()),
        )
      )
        continue;
      if (cells.some(nothing) && !cells.every(nothing)) return { column, called: (i) => !nothing(cells[i]!) };
    }
  return null;
}
