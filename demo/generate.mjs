// Writes four synthetic lead lists. Every row is invented; the seed is fixed, so the files never change.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const here = (f) => fileURLToPath(new URL(f, import.meta.url));
function random(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const day = (t) => new Date(t).toISOString().slice(0, 10);

function make(file, seed, story) {
  const r = random(seed);
  const pick = (o) => {
    let x = r() * Object.values(o).reduce((a, b) => a + b, 0);
    for (const [k, w] of Object.entries(o)) if ((x -= w) <= 0) return k;
    return Object.keys(o)[0];
  };
  const normal = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  const start = Date.UTC(2025, 8, 1),
    span = 425,
    today = Date.UTC(2026, 10, 30);
  const rows = [];
  for (let i = 0; i < 1800; i++) {
    const created = start + Math.floor((i / 1800) * span) * 864e5;
    const source = pick({ "Website form": 34, Webinar: 24, "Paid search": 20, Event: 12, Referral: 10 });
    const region = pick({ "North America": 48, Europe: 33, "Asia Pacific": 19 });
    const industry = pick({
      Software: 30,
      Manufacturing: 22,
      "Financial services": 18,
      Healthcare: 16,
      Retail: 14,
    });
    const seniority = pick({ Individual: 38, Manager: 32, Director: 19, "Vice president": 11 });
    const employees = Math.max(4, Math.round(Math.exp(4.7 + normal() * 1.35)));
    const demo = r() < (source === "Website form" ? 0.42 : 0.14) ? "Yes" : "No";
    const pages = Math.max(1, Math.round(Math.exp(1.2 + normal() * 0.75)));
    const emails = Math.floor(-Math.log(1 - r()) * 4);
    const fit =
      0.55 * Math.min(2, Math.max(-2, (Math.log(employees) - 4.7) / 1.1)) +
      { Individual: -0.7, Manager: 0, Director: 0.6, "Vice president": 0.8 }[seniority] +
      (demo === "Yes" ? 1.15 : -0.2) +
      { Referral: 0.8, "Website form": 0.1, "Paid search": -0.1, Event: 0, Webinar: -0.5 }[source];
    const won = r() < 1 / (1 + Math.exp(-(fit - 2.15)));
    const cycle = Math.max(3, Math.round(Math.exp(3.5 + normal() * 0.55)));
    const closed = created + cycle * 864e5;
    const status = closed > today ? "Open" : won ? "Won" : "Lost";
    const clamp = (x) => Math.round(Math.min(100, Math.max(0, x)));
    const score = story.score({ fit, pages, emails, normal, status, clamp });
    const row = {
      lead_id: `L-${String(10001 + i)}`,
      created_date: day(created),
      lead_source: source,
      region,
      industry,
      seniority,
      employees,
      demo_request: demo,
      pages_viewed: pages,
      emails_opened: emails,
      lead_score: score,
      status,
      close_date: status === "Open" ? "" : day(closed),
    };
    rows.push({ ...row, ...(story.extra?.({ status, closed, r, employees }) ?? {}) });
  }
  const cols = Object.keys(rows[0]);
  writeFileSync(
    here(file),
    [cols.join(","), ...rows.map((x) => cols.map((c) => x[c]).join(","))].join("\n") + "\n",
  );
}

// Seeds were chosen to be typical draws of each story, without a chance trend or odd group in the useless score.
// Over 60 seeds the coin-flip recipe averages 49.6 in 100, so its result comes from the recipe and not the seed.
make("working-score.csv", 11, { score: ({ fit, normal, clamp }) => clamp(48 + 15 * fit + 11 * normal()) });
make("coin-flip-score.csv", 45, {
  score: ({ pages, emails, normal, clamp }) => clamp(12 + 3.4 * pages + 5.2 * emails + 5 * normal()),
});
make("backwards-score.csv", 33, {
  score: ({ fit, normal }) => Math.min(5, Math.max(1, Math.round(3.1 - 0.95 * fit + 0.75 * normal()))),
});
make("leaky-score.csv", 44, {
  score: ({ fit, normal, status, clamp }) => clamp(34 + 9 * fit + 9 * normal() + (status === "Won" ? 46 : 0)),
  extra: ({ status, closed, r, employees }) => ({
    contract_value: status === "Won" ? Math.round((4 + r() * 9) * Math.sqrt(employees)) * 100 : "",
    onboarding_call: status === "Won" ? day(closed + (2 + Math.floor(r() * 12)) * 864e5) : "",
  }),
});
