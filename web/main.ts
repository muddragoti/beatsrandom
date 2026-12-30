import "@fontsource-variable/gabarito/wght.css";
import "@fontsource-variable/instrument-sans/wght.css";
import "./style.css";
import { columnsText, EVERYONE_ELSE, type Mapping } from "../src/core/index.js";
import type { Answer, Ask, OutcomeValues } from "./worker.js";
import { coins } from "./charts.js";
import { h, int } from "./dom.js";
import { results } from "./results.js";

type Ready = Extract<Answer, { ok: true }>;
const main = document.getElementById("main")!;
const live = document.getElementById("live")!;

// ---- light and dark -------------------------------------------------------------------------------------------------
const themeButton = document.getElementById("theme")!;
const isDark = () =>
  (document.documentElement.dataset.theme ??
    (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) === "dark";
const nameTheme = () => {
  themeButton.replaceChildren(isDark() ? "Light" : "Dark", h("span", { class: "rest" }, " mode"));
};
themeButton.addEventListener("click", () => {
  const next = isDark() ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem("theme", next);
  } catch {
    /* storage is blocked: the choice lasts until reload */
  }
  nameTheme();
});
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", nameTheme);
nameTheme();

// On GitHub Pages the address names the repository. Anywhere else the link stays hidden.
const [owner, pages] = [location.hostname.split(".github.io")[0], location.hostname.endsWith(".github.io")],
  source = document.getElementById("source") as HTMLAnchorElement;
if (pages && owner) {
  source.href = `https://github.com/${owner}/${location.pathname.split("/")[1] ?? ""}`;
  source.hidden = false;
}

// ---- the worker -----------------------------------------------------------------------------------------------------
let worker: Worker | null = null;
let last = 0;
const waiting = new Map<number, (a: Answer) => void>();
type Question = Ask extends infer A ? (A extends Ask ? Omit<A, "id"> : never) : never;
function wake(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (m: MessageEvent<Answer>) => {
    waiting.get(m.data.id)?.(m.data);
    waiting.delete(m.data.id);
  };
  worker.onerror = () => {
    for (const [id, f] of waiting)
      f({
        id,
        ok: false,
        problem: "Something went wrong while reading this file. Reload the page and try again.",
      });
    waiting.clear();
    worker = null;
  };
  return worker;
}
function ask(q: Question): Promise<Answer> {
  const id = ++last;
  return new Promise((r) => {
    waiting.set(id, r);
    wake().postMessage({ ...q, id });
  });
}

// ---- examples -------------------------------------------------------------------------------------------------------
const EXAMPLES = [
  { key: "working-score", name: "A score that works", get: () => import("../demo/working-score.csv?raw") },
  {
    key: "coin-flip-score",
    name: "One that does nothing",
    get: () => import("../demo/coin-flip-score.csv?raw"),
  },
  {
    key: "backwards-score",
    name: "One that is backwards",
    get: () => import("../demo/backwards-score.csv?raw"),
  },
  { key: "leaky-score", name: "One that is too good", get: () => import("../demo/leaky-score.csv?raw") },
] as const;

// ---- start page -----------------------------------------------------------------------------------------------------
function start(problem?: string): void {
  document.title = "Does your lead score beat a coin flip?";
  const input = h("input", {
    type: "file",
    id: "file",
    accept: ".csv,.xlsx,.tsv,.txt,text/csv",
    class: "sr",
    onchange: () => {
      const f = input.files?.[0];
      if (f) void load(f, f.name, false);
    },
  });
  const drop = h(
    "label",
    { class: "drop", for: "file" },
    h("strong", null, "Choose a list of finished leads"),
    h("span", null, "or drop it here. A CSV or an Excel file with a score column and a won or lost column."),
  );
  for (const t of ["dragenter", "dragover"]) drop.addEventListener(t, () => drop.classList.add("over"));
  for (const t of ["dragleave", "drop"]) drop.addEventListener(t, () => drop.classList.remove("over"));

  main.replaceChildren(
    h(
      "section",
      { class: "hero wrap" },
      h(
        "div",
        { class: "hero-text" },
        h("h1", null, "Does your lead score beat a coin flip?"),
        h(
          "p",
          { class: "lede" },
          "Take one lead you won and one you lost. A good score ranks the winner higher. A coin gets it right half the time. This page checks yours.",
        ),
        input,
        drop,
        problem ? h("p", { class: "problem", role: "alert" }, problem) : null,
        h(
          "p",
          { class: "private" },
          "From HubSpot, export contacts with Record ID, Create Date, Lifecycle Stage, Lead Status and your score. From Salesforce, a report of closed opportunities or leads with the score, the stage or status, and both dates.",
        ),
        h(
          "p",
          { class: "private" },
          "Your file stays in this browser tab. Nothing on the page sends it, and the browser is told to block uploads and forms. Once open, the page works without a connection.",
        ),
        h(
          "div",
          { class: "examples" },
          h("p", null, "No file handy? Open an example, made from invented leads."),
          h(
            "div",
            null,
            EXAMPLES.map((e) =>
              h(
                "button",
                {
                  type: "button",
                  class: "second",
                  "data-example": e.key,
                  onclick: () => void example(e.key),
                },
                e.name,
              ),
            ),
          ),
        ),
      ),
      h(
        "div",
        { class: "hero-coins" },
        coins(74, "Example: a score that picks the winner 74 times in 100. A coin gets 50.", true),
        h("p", null, "Example: a score that picks the winner 74 times in 100."),
      ),
    ),
    h(
      "section",
      { class: "wrap about" },
      h(
        "div",
        null,
        h("h2", null, "What you find out"),
        h(
          "ul",
          null,
          h(
            "li",
            null,
            h("strong", null, "Whether the score works."),
            " A plain yes, no, or not enough results yet, with the likely range.",
          ),
          h(
            "li",
            null,
            h("strong", null, "What it is worth."),
            " If reps can call 40 leads a week, how many more wins the score finds than random order.",
          ),
          h(
            "li",
            null,
            h("strong", null, "Whether it cheats."),
            " Columns filled in after the sale make any score look brilliant. They get flagged.",
          ),
          h(
            "li",
            null,
            h("strong", null, "Whether something simpler wins."),
            " A short points table, learned from older leads and tested on newer ones.",
          ),
        ),
      ),
      h(
        "div",
        null,
        h("h2", null, "Before you trust the answer"),
        h(
          "p",
          null,
          "Use the score each lead had on the day it arrived. Many systems keep raising a score as the deal moves along, so today's score already knows who bought. A CSV exported today usually has that problem.",
        ),
        h(
          "p",
          null,
          "On HubSpot, export the property history of your score as well. Once your list is checked, this page can put each score back to the day its lead arrived. The command line tool can read the same history with a read-only key. In a copy of the source code, run:",
        ),
        h(
          "div",
          { class: "scroll", tabindex: "0", role: "region", "aria-label": "Command" },
          h(
            "code",
            null,
            "npm ci && npm run build:lib && node dist/cli/main.js pull hubspot --score-property your_score_property --lost-property hs_lead_status --lost unqualified,bad_timing --out leads.csv",
          ),
        ),
        h(
          "p",
          null,
          "Replace your_score_property with the internal name of your score. HubSpot shows it under Settings, Properties. After --lost, name every status your team uses for a lead that is lost, above all the ones for good prospects who said no.",
        ),
      ),
    ),
  );
}

function busy(name: string): void {
  main.replaceChildren(
    h(
      "section",
      { class: "wrap busy", "aria-busy": "true" },
      h("h1", null, `Checking ${name}`),
      h(
        "div",
        { class: "verdict-shape" },
        h(
          "div",
          null,
          h("span", { class: "bone w60" }),
          h("span", { class: "bone big" }),
          h("span", { class: "bone w80" }),
          h("span", { class: "bone w40" }),
        ),
        h("span", { class: "bone square" }),
      ),
    ),
  );
  live.textContent = `Checking ${name}`;
}

// ---- running --------------------------------------------------------------------------------------------------------
let shown = 0;
async function load(file: File | string, name: string, invented: boolean): Promise<void> {
  const turn = ++shown;
  const wait = setTimeout(() => {
    if (turn === shown) busy(name);
  }, 80);
  const a = await ask({ do: "load", file });
  clearTimeout(wait);
  if (turn !== shown) return;
  if (!a.ok) {
    start(a.problem);
    live.textContent = a.problem;
    return;
  }
  show(a, name, invented);
}
async function example(key: string): Promise<void> {
  const e = EXAMPLES.find((x) => x.key === key)!;
  const turn = ++shown;
  busy("the example");
  const csv = await e.get().then(
    (x) => x.default,
    () => null,
  );
  if (turn !== shown) return;
  if (csv === null) start("The example could not be loaded. Check your connection and try again.");
  else await load(csv, `Example: ${e.name.toLowerCase()}`, true);
}

async function putBack(file: File | null, mapping: Mapping, name: string): Promise<string | null> {
  const turn = ++shown,
    a = await ask({ do: "history", file, mapping });
  if (turn !== shown) return null;
  if (!a.ok) return a.problem;
  show(a, name, false);
  return null;
}

function show(a: Ready, name: string, invented: boolean): void {
  const columns = columnPicker(a, name, invented),
    found = a.report
      ? results(a.report, { invented, weeks: a.weeks, putBack: (f) => putBack(f, a.mapping, name) })
      : [];
  main.replaceChildren(
    h(
      "div",
      { class: "wrap file-bar" },
      h(
        "div",
        null,
        h("strong", null, name),
        h(
          "span",
          null,
          a.report
            ? `${a.report.leads === a.report.rowsRead ? "" : `${int(a.report.leads)} of `}${int(a.report.rowsRead)} rows used`
            : "",
        ),
      ),
      h(
        "div",
        null,
        invented
          ? h(
              "select",
              {
                "aria-label": "Example",
                onchange: (ev: Event) => void example((ev.target as HTMLSelectElement).value),
              },
              EXAMPLES.map((x) =>
                h("option", { value: x.key, selected: name.endsWith(x.name.toLowerCase()) }, x.name),
              ),
            )
          : null,
        h(
          "button",
          {
            type: "button",
            class: "second",
            onclick: () => {
              shown++;
              start();
              window.scrollTo(0, 0);
            },
          },
          "Check another file",
        ),
      ),
    ),
    // A question comes before the columns that answer it.
    ...(a.report?.verdict.kind === "unclear" ? [...found, columns] : [columns, ...found]),
  );
  document.title = a.report ? `${a.report.verdict.title} | beatsrandom` : "Choose the columns | beatsrandom";
  live.textContent = a.report ? `${a.report.verdict.title}. ${a.report.verdict.detail}` : (a.problem ?? "");
  window.scrollTo(0, 0);
  main.focus({ preventScroll: true });
}

/** The choice to look for the column of companies by its name. No column has this number. */
const BY_NAME = -9;

// ---- choosing columns -----------------------------------------------------------------------------------------------
function columnPicker(a: Ready, name: string, invented: boolean): HTMLElement {
  const m: Mapping = { ...a.mapping };
  let values = a.outcome,
    lostIn = a.lostIn;
  const valuesBox = h("div", { class: "values" });
  const pick = (
    label: string,
    key: "score" | "outcome" | "lostColumn" | "created" | "outcomeDate" | "segment" | "company" | "versus",
    need: boolean,
    none = need ? "Choose a column" : "None",
  ) =>
    h(
      "label",
      null,
      label,
      h(
        "select",
        {
          "data-role": key,
          onchange: async (e: Event) => {
            const chosen = Number((e.target as HTMLSelectElement).value);
            if (key === "company" && chosen === BY_NAME) return void delete m.company;
            m[key] = chosen;
            if (key !== "outcome" && key !== "lostColumn") return;
            const r = await ask({ do: key === "outcome" ? "outcome" : "lost", column: m[key] });
            if (!r.ok) return;
            lostIn = r.lostIn;
            if (key === "outcome") {
              values = r.outcome;
              Object.assign(m, {
                won: r.mapping.won,
                lost: r.mapping.lost,
                filledMeansWon: r.mapping.filledMeansWon,
                lostColumn: r.mapping.lostColumn,
                lostFilled: r.mapping.lostFilled,
              });
              document.querySelector<HTMLSelectElement>("[data-role=lostColumn]")!.value = String(
                m.lostColumn,
              );
            } else {
              m.lost = m.lostColumn! >= 0 ? lostIn.lost : values.lost;
              // A column of dates, such as "Lost time", marks a lead as lost by holding one.
              m.lostFilled = m.lostColumn! >= 0 && !lostIn.lost.length && lostIn.byDate;
            }
            drawValues();
          },
        },
        key === "company"
          ? h("option", { value: BY_NAME, selected: m.company === undefined }, "Found by its name")
          : null,
        h("option", { value: -1, selected: (m[key] ?? (key === "company" ? BY_NAME : -1)) === -1 }, none),
        key === "lostColumn"
          ? h(
              "option",
              { value: EVERYONE_ELSE, selected: m[key] === EVERYONE_ELSE },
              "Nowhere: all others were lost",
            )
          : null,
        a.headers.map((x, i) => h("option", { value: i, selected: m[key] === i }, x)),
      ),
    );

  type Choice = "out" | "won" | "lost";
  const WORDS: Record<Choice, string> = { out: "Leave out", won: "Won", lost: "Lost" };
  /** One row for each value of a column, with what it can count as. */
  const each = (v: OutcomeValues, choices: Choice[]) =>
    h(
      "div",
      { class: "each" },
      v.many
        ? h("p", null, "This column has too many different values. Choose another.")
        : v.counts.map(([k, n]) => {
            const now = (): Choice =>
              choices.includes("won") && m.won.includes(k)
                ? "won"
                : choices.includes("lost") && m.lost.includes(k)
                  ? "lost"
                  : "out";
            return h(
              "label",
              null,
              h("span", null, k === "" ? "Blank" : k, h("small", null, int(n))),
              h(
                "select",
                {
                  onchange: (e: Event) => {
                    const to = (e.target as HTMLSelectElement).value;
                    if (choices.includes("won")) m.won = m.won.filter((x) => x !== k);
                    if (choices.includes("lost")) m.lost = m.lost.filter((x) => x !== k);
                    if (to === "won") m.won.push(k);
                    else if (to === "lost") m.lost.push(k);
                  },
                },
                choices.map((c) =>
                  h(
                    "option",
                    { value: c, selected: now() === c },
                    c === "out" && !choices.includes("lost") ? "Not won" : WORDS[c],
                  ),
                ),
              ),
            );
          }),
    );
  function drawValues(): void {
    if (m.outcome < 0) {
      valuesBox.replaceChildren();
      return;
    }
    const elsewhere = (m.lostColumn ?? -1) >= 0,
      others = m.lostColumn === EVERYONE_ELSE;
    valuesBox.replaceChildren(
      h(
        "label",
        { class: "tick" },
        h("input", {
          type: "checkbox",
          checked: m.filledMeansWon,
          onchange: (e: Event) => {
            m.filledMeansWon = (e.target as HTMLInputElement).checked;
            drawValues();
          },
        }),
        elsewhere || others ? "Any value means won" : "Any value means won, blank means lost",
      ),
      ...(m.filledMeansWon
        ? []
        : [each(values, elsewhere || others ? ["out", "won"] : ["out", "won", "lost"])]),
      ...(elsewhere
        ? [
            h(
              "label",
              { class: "tick" },
              h("input", {
                type: "checkbox",
                checked: m.lostFilled === true,
                onchange: (e: Event) => {
                  m.lostFilled = (e.target as HTMLInputElement).checked;
                  drawValues();
                },
              }),
              `Any value in "${a.headers[m.lostColumn!]}" means lost`,
            ),
            ...(m.lostFilled
              ? []
              : [
                  h("p", null, `Which values of "${a.headers[m.lostColumn!]}" mean lost?`),
                  each(lostIn, ["out", "lost"]),
                ]),
          ]
        : []),
    );
  }
  drawValues();

  const go = h(
    "button",
    {
      type: "button",
      class: "first",
      onclick: async () => {
        go.disabled = true;
        go.textContent = "Checking";
        const turn = ++shown;
        const r = await ask({
          do: "analyze",
          mapping: { ...m, rivals: [], scoreRivals: [], weak: false, sure: true },
        }); // a person has now chosen
        if (turn !== shown) return;
        if (r.ok) show(r, name, invented);
        else start(r.problem);
      },
    },
    "Check these columns",
  );

  return h(
    "section",
    { class: "wrap" },
    h(
      "details",
      { class: "columns", open: !a.report || a.report.verdict.kind === "unclear" },
      h("summary", null, a.report ? `${columnsText(a.report)} Change columns` : "Choose the columns"),
      a.problem ? h("p", { class: "problem", role: "alert" }, a.problem) : null,
      h(
        "div",
        { class: "picks" },
        pick("Lead score", "score", true),
        pick("Outcome", "outcome", true),
        pick("Lost leads are marked in", "lostColumn", false, "The outcome column"),
        pick("Date created", "created", false),
        pick("Date won or lost", "outcomeDate", false),
        pick("Compare groups by", "segment", false),
        pick("Company of each lead", "company", false),
        pick("Compare with another score", "versus", false),
        h(
          "label",
          null,
          "Only leads created since",
          h("input", {
            type: "date",
            "data-role": "since",
            value: m.since === undefined ? "" : new Date(m.since).toISOString().slice(0, 10),
            onchange: (e: Event) => {
              const day = (e.target as HTMLInputElement).valueAsNumber;
              if (Number.isNaN(day)) delete m.since;
              else m.since = day;
            },
          }),
        ),
      ),
      valuesBox,
      go,
    ),
  );
}

// Dropping a file works anywhere on the page.
window.addEventListener("dragover", (e) => {
  e.preventDefault();
});
window.addEventListener("drop", (e) => {
  e.preventDefault();
  const f = e.dataTransfer?.files[0];
  if (f) void load(f, f.name, false);
});
start();
// Fetch the parts that are only needed later, so that the page keeps working if the connection goes.
window.addEventListener("load", () => {
  wake();
  void Promise.allSettled([...EXAMPLES.map((e) => e.get()), import("./font.js")]);
});
