import {
  answered,
  between,
  capacityAt,
  challengerText,
  countedText,
  dayText,
  growingText,
  MIN_LOSSES,
  MIN_WINS,
  moneyText,
  pairText,
  payoff,
  picks,
  rateText,
  segmentText,
  settledText,
  shareFacts,
  shareSvg,
  span,
  splitText,
  toMarkdown,
  trendText,
  versusText,
  type Report,
} from "../src/core/index.js";
import { bandBars, calibrationRows, capacityChart, coins, ranges } from "./charts.js";
import { asTable, h, int, pct, plural, table } from "./dom.js";

interface Context {
  invented: boolean;
  weeks: number | null;
  /** Puts scores back with a history file, or returns to today's scores without one. Resolves to what went wrong, or to nothing when a new answer is on the page. */
  putBack: (file: File | null) => Promise<string | null>;
}
const p3 = (p: number) => (p < 0.001 ? "under 0.001" : p.toFixed(3));
const block = (title: string, lead: string | null, ...kids: (Node | null)[]) =>
  h(
    "section",
    { class: "wrap block" },
    h("div", { class: "block-text" }, h("h2", null, title), lead ? h("p", null, lead) : null),
    h("div", { class: "block-body" }, kids),
  );

export function results(r: Report, c: Context): HTMLElement[] {
  const enough = answered(r);
  const out: (HTMLElement | null)[] = [verdict(r, enough, c)];
  if (!enough && r.cohorts.length) out.push(time(r));
  if (!enough && r.leaks.length) out.push(leaks(r));
  if (enough) {
    if (r.leaks.length) out.push(leaks(r));
    out.push(
      payoff(r) ? capacity(r, c) : null,
      byScore(r),
      versus(r),
      challenger(r),
      time(r),
      segments(r),
      calibrated(r),
      share(r, c),
      numbers(r),
    );
  }
  return out.filter((x) => x !== null);
}

function verdict(r: Report, enough: boolean, c: Context): HTMLElement {
  const x = r.result;
  const left = h(
    "div",
    { class: "verdict-text" },
    h("h1", null, r.verdict.title),
    h("p", { class: "lede" }, r.verdict.detail),
    r.caveats.map((c) => h("p", { class: "caveat" }, c)),
  );
  if (enough && x) {
    left.append(
      h(
        "p",
        { class: "score-line" },
        h("strong", null, picks(x.auc)),
        h("span", null, "in 100", h("br", null), `Likely range ${span(x.low, x.high)}. A coin gets 50.`),
      ),
    );
    left.append(h("p", { class: "pair" }, pairText));
    if (rateText(r)) left.append(h("p", { class: "rates" }, rateText(r)));
    if (r.next) left.append(h("p", { class: "next" }, h("strong", null, "What to do. "), r.next));
    if (r.rebuilt)
      left.append(
        h("p", { class: "when" }, h("strong", null, "Day-one scores. "), dayText(r)),
        h(
          "button",
          { type: "button", class: "second", id: "today", onclick: () => void c.putBack(null) },
          "Use today's scores again",
        ),
      );
    else
      left.append(
        h(
          "p",
          { class: "when" },
          h("strong", null, "Is this the score from the day each lead arrived? "),
          `If it is today's score, it may already know who bought${x.low > 0.5 ? ", and the real answer is worse" : ", and this result says nothing about new leads"}.`,
        ),
        ...(c.invented || r.scoreKind !== "number" ? [] : [putBack(c)]),
      );
    if (r.verdict.kind === "strong" || r.verdict.kind === "useful" || r.verdict.kind === "barely")
      if (!r.columns.calls)
        left.append(
          h(
            "p",
            { class: "when" },
            h("strong", null, "Did reps call high scores first? "),
            "Then low scores had less chance to win, which flatters any score. Add a column with the number of calls, and leads are compared with others that were called as often.",
          ),
        );
  } else if (r.verdict.kind === "not-enough-data" && (r.wins < MIN_WINS || r.losses < MIN_LOSSES)) {
    left.append(
      progress("Wins", r.wins, MIN_WINS),
      progress("Losses", r.losses, MIN_LOSSES),
      h(
        "p",
        { class: "when" },
        "With fewer results, luck alone can make a useless score look good. Add older leads, or come back when more have closed.",
      ),
    );
  }
  if (r.maturity?.setAside)
    left.append(h("p", { class: "when" }, h("strong", null, "Newest leads left out. "), settledText(r)));
  if (r.counted.won.length || r.counted.lost.length)
    left.append(h("p", { class: "counted" }, countedText(r)));
  // A question comes first. Otherwise the first notes are worth reading, and the rest is there for whoever wants it.
  const first = r.verdict.kind === "unclear" ? [] : r.warnings.slice(0, SHOWN),
    rest = [
      ...r.warnings.slice(first.length),
      ...r.excluded.map((e) => `${plural(e.count, "row")} left out: ${e.reason}.`),
    ];
  const bullets = (notes: string[]) =>
    h(
      "ul",
      null,
      notes.map((n) => h("li", null, n)),
    );
  if (first.length || rest.length)
    left.append(
      h(
        "div",
        { class: "notes" },
        first.length ? bullets(first) : null,
        rest.length
          ? h(
              "details",
              null,
              h(
                "summary",
                null,
                plural(rest.length, first.length ? "more note" : "note"),
                " about this file",
              ),
              bullets(rest),
            )
          : null,
      ),
    );
  return h(
    "section",
    { class: "verdict" },
    h(
      "div",
      { class: "wrap" },
      left,
      enough && x
        ? coins(
            picks(x.auc),
            `The score picked the winner ${picks(x.auc)} times in 100. A coin gets 50.`,
            true,
          )
        : null,
    ),
  );
}
/** Notes shown without a click. */
const SHOWN = 2;

/** Takes HubSpot's export of the score's history, for a file that holds today's scores. */
function putBack(c: Context): HTMLElement {
  const problem = h("p", { class: "problem", role: "alert", hidden: true }),
    label = h("label", { class: "second", for: "history" }, "Choose the history file");
  const input = h("input", {
    type: "file",
    id: "history",
    accept: ".csv,.xlsx,.tsv,.txt,text/csv",
    class: "sr",
    onchange: () => {
      const f = input.files?.[0];
      if (!f) return;
      label.textContent = "Putting scores back";
      problem.hidden = true;
      void c.putBack(f).then((p) => {
        if (p === null) return;
        label.textContent = "Choose the history file";
        input.value = "";
        problem.textContent = p;
        problem.hidden = false;
      });
    },
  });
  return h(
    "details",
    { class: "rebuild" },
    h("summary", null, "On HubSpot? Put back the scores from that day"),
    h(
      "p",
      null,
      "In HubSpot, open Settings, then Properties. Hover over your score, choose More, then Export property history, as a CSV. Choose that file here. This list also needs HubSpot's Record ID and Create Date, and should have Became a Customer Date. Each lead gets the score it had one day after it was created.",
    ),
    h(
      "p",
      null,
      "This follows HubSpot's description of that export. It has not been tried on a real one yet, so it refuses a file whose newest scores do not match this list.",
    ),
    input,
    label,
    problem,
  );
}

const progress = (label: string, have: number, need: number) =>
  h(
    "div",
    { class: "have" },
    h("span", null, label),
    h("meter", {
      min: 0,
      max: need,
      value: Math.min(have, need),
      "aria-label": `${label}: ${have} of ${need}`,
    }),
    h("span", null, `${int(have)} of ${need}`),
  );

function leaks(r: Report): HTMLElement {
  return block(
    "Columns that may know the answer already",
    "These look like they were filled in after the deal was decided. If your score uses one, its result means nothing for new leads.",
    h(
      "ul",
      { class: "leaks" },
      r.leaks.map((l) =>
        h(
          "li",
          null,
          h(
            "span",
            { class: `flag ${l.level}` },
            { leak: "Very likely", check: "Check", same: "Expected" }[l.level],
          ),
          h("div", null, h("strong", null, l.column), h("p", null, l.reason)),
        ),
      ),
    ),
  );
}

function capacity(r: Report, c: Context): HTMLElement {
  const say = h("p", { class: "say", "aria-live": "polite" }),
    amount = h("output", { for: "reach" });
  const slider = h("input", { type: "range", id: "reach", min: 1, max: 100, value: 20 });
  const set = (share: number) => {
    slider.value = String(Math.max(1, Math.round(share * 100)));
    draw();
  };
  const chart = capacityChart(r.capacity, r.wins, set);
  function draw(): void {
    const share = Number(slider.value) / 100,
      p = capacityAt(r.capacity, share),
      more = Math.round(p.found) - Math.round(p.random);
    slider.style.setProperty("--fill", `${share * 100}%`);
    amount.textContent = `${int(p.leads)} of ${int(r.leads)} leads${c.weeks ? `, about ${int(Math.max(1, p.leads / c.weeks))} a week` : ""}`;
    slider.setAttribute("aria-valuetext", amount.textContent);
    say.replaceChildren(
      "Your score finds ",
      h("strong", { class: "n-score" }, int(p.found)),
      ` of ${int(r.wins)} wins. Random order finds `,
      h("strong", { class: "n-coin" }, int(p.random)),
      more > 0
        ? `. That is ${int(more)} more.`
        : more < 0
          ? `. That is ${int(-more)} fewer.`
          : ". That is the same.",
    );
    chart.mark(share);
  }
  slider.addEventListener("input", draw);
  draw();
  return block(
    "If reps can only call some of them",
    "Move the slider to the number of leads your team has time for.",
    h("div", { class: "reach" }, h("label", { for: "reach" }, "Leads worked"), amount, slider),
    say,
    r.money ? h("p", { class: "say money" }, moneyText(r)) : null,
    chart.el,
    asTable(
      ["Leads worked", "Wins by score", "Likely range", "Wins at random"],
      [0.1, 0.2, 0.3, 0.5, 0.7].map((x) => {
        const p = capacityAt(r.capacity, x);
        return [`${int(p.leads)} (${pct(x)})`, int(p.found), between(p.low, p.high, int), int(p.random)];
      }),
    ),
  );
}

function byScore(r: Report): HTMLElement {
  const tens = r.bandsAre === "tenths";
  return block(
    "Win rate by score",
    tens
      ? "Leads split into ten equal groups, best scores first. With a useful score the bars shrink on the way down."
      : "One bar for each score, best first. With a useful score the bars shrink on the way down.",
    bandBars(r.bands, r.wins / r.leads),
    asTable(
      ["Score", "Leads", "Wins", "Win rate", "Against average"],
      r.bands.map((b) => [b.label, int(b.leads), int(b.wins), pct(b.rate, 1), `${b.lift.toFixed(2)}x`]),
    ),
  );
}

function versus(r: Report): HTMLElement | null {
  const v = r.versus;
  if (!v) return null;
  return block(
    "Which score is better?",
    versusText(r),
    ranges([
      { label: r.columns.score!, result: v.score },
      { label: v.column, result: v.other, tone: "plain" },
    ]),
    h(
      "p",
      { class: "fine" },
      `The gap is ${between(v.differenceLow, v.differenceHigh, (x) => (x * 100).toFixed(1))} in 100, counted as the second score minus the first, with p ${v.pValue < 0.001 ? "under 0.001" : `= ${v.pValue.toFixed(3)}`}.`,
    ),
  );
}

function challenger(r: Report): HTMLElement {
  const c = r.challenger;
  if (!c) return block("Could something simpler do better?", r.challengerSkipped ?? "", null);
  return block(
    "Could something simpler do better?",
    `This is a short points table built from your other columns. ${challengerText(r)}`,
    ranges([
      { label: "Your score", result: c.score },
      { label: "Points table", result: c.challenger, tone: "plain" },
    ]),
    h("p", { class: "fine" }, splitText(c)),
    r.growing.length ? h("p", { class: "fine" }, growingText(r)) : null,
    h(
      "details",
      { class: "as-table" },
      h("summary", null, "Show the points table"),
      h("p", { class: "fine" }, "Add up the points for each lead. Ten points double the odds of a win."),
      h(
        "div",
        { class: "rules" },
        c.rules.map((x) =>
          table(
            [x.column, "Points"],
            x.bands.map((b) => [b.label, `${b.points > 0 ? "+" : ""}${b.points}`]),
          ),
        ),
      ),
    ),
  );
}

function time(r: Report): HTMLElement | null {
  if (r.cohorts.length === 0) return null;
  const m = r.maturity;
  return block(
    "Is it holding up over time?",
    trendText(r),
    ranges(
      r.cohorts.map((c) => ({
        label: c.label,
        note: c.immature ? "too recent" : `${int(c.wins)} won`,
        result: c.result,
        empty: `Only ${plural(c.wins, "win")} so far`,
        tip: [
          `${plural(c.leads, "lead")}, ${int(c.wins)} won`,
          ...(c.immature ? ["These results are not settled yet"] : []),
        ],
      })),
    ),
    m && m.immatureLeads > 0
      ? h(
          "p",
          { class: "fine" },
          `Half of wins take ${plural(m.medianDays, "day")} or less. ${settledText(r)}`,
        )
      : null,
  );
}

function segments(r: Report): HTMLElement | null {
  if (r.segments.length === 0) return null;
  return block(
    "Does it work for every group?",
    segmentText(r),
    ranges(
      r.segments.map((x) => ({
        label: x.name,
        note: x.flagged ? "clearly different" : `${int(x.wins)} won`,
        result: x.result,
        tip: [`${plural(x.leads, "lead")}, ${int(x.wins)} won`],
      })),
    ),
    r.segments.length + r.segmentsLeftOut > 2
      ? h(
          "p",
          { class: "fine" },
          "Checking many groups turns up odd ones by chance, so the bar for calling one different rises with the number of groups.",
        )
      : null,
  );
}

function calibrated(r: Report): HTMLElement | null {
  if (!r.calibration) return null;
  const off = r.calibration.reduce((a, b) => a + Math.abs(b.predicted - b.observed) * b.leads, 0) / r.leads;
  return block(
    "Can you take the number literally?",
    `Your score looks like a chance of winning. On average it is ${Math.round(off * 100)} points away from what happened.`,
    h(
      "div",
      { class: "legend" },
      h("span", null, h("i", { class: "swatch said" }), "What the score said"),
      h("span", null, h("i", { class: "swatch dot" }), "What happened"),
    ),
    calibrationRows(r.calibration),
  );
}

function save(name: string, data: Blob): void {
  const url = URL.createObjectURL(data);
  h("a", { href: url, download: name }).click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 10_000);
}

async function cardSvg(r: Report, invented: boolean): Promise<string> {
  const font = (await import("./font.js")).default;
  return shareSvg(shareFacts(r)!, {
    invented,
    fontFace: `@font-face{font-family:Gabarito;font-weight:400 900;src:url(${font}) format("woff2")}`,
  });
}

function share(r: Report, c: Context): HTMLElement {
  const img = h("img", {
    width: 1200,
    height: 630,
    alt: `Share card. ${shareFacts(r)!.title}. Shown a lead you won and one you lost, it ranks the winner higher ${picks(r.result!.auc)} times in 100. A coin gets 50.`,
  });
  const ready = cardSvg(r, c.invented).then((svg) => {
    img.src = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    return svg;
  });
  const png = async () => {
    await ready;
    await img.decode();
    const k = h("canvas", { width: 2400, height: 1260 });
    k.getContext("2d")!.drawImage(img, 0, 0, 2400, 1260);
    k.toBlob((b) => {
      if (b) save("lead-score-check.png", b);
    }, "image/png");
  };
  const text = (kind: "md" | "json") => () => {
    save(
      `lead-score-check.${kind}`,
      new Blob([kind === "md" ? toMarkdown(r) : JSON.stringify(r, null, 2)], {
        type: kind === "md" ? "text/markdown" : "application/json",
      }),
    );
  };
  return block(
    "Take it to your team",
    `The card holds totals only: no names, no rows, no column names.${c.invented ? " This one is from invented leads." : ""}`,
    h("div", { class: "card-shot" }, img),
    h(
      "div",
      { class: "actions" },
      h("button", { type: "button", class: "first", onclick: () => void png() }, "Download card"),
      h(
        "button",
        {
          type: "button",
          class: "second",
          onclick: () =>
            void ready.then((x) => {
              save("lead-score-check.svg", new Blob([x], { type: "image/svg+xml" }));
            }),
        },
        "Card as SVG",
      ),
      h("button", { type: "button", class: "second", onclick: text("md") }, "Full report"),
      h("button", { type: "button", class: "second", onclick: text("json") }, "Data as JSON"),
    ),
    h(
      "p",
      { class: "fine" },
      "The full report and the JSON do include column and group names from your file.",
    ),
  );
}

function numbers(r: Report): HTMLElement {
  const x = r.result!,
    c = r.challenger;
  const rows: [string, string][] = [
    ["Area under the ROC curve", `${x.auc.toFixed(4)}, ties count half`],
    [
      "95% interval",
      `${between(x.low, x.high, (v) => v.toFixed(4))}, DeLong, on the logit scale${r.columns.company ? ", by company" : ""}`,
    ],
    ["Standard error", x.se.toFixed(4)],
    ["Finished leads", `${int(r.leads)}: ${int(r.wins)} won, ${int(r.losses)} lost`],
    ["Different scores", int(r.distinctScores)],
    ["Ranges on wins found", "Stratified bootstrap, fixed seed, 95%"],
    ...(c
      ? [
          [
            "Points table against score",
            `${c.difference >= 0 ? "+" : ""}${c.difference.toFixed(4)} (${between(c.differenceLow, c.differenceHigh, (v) => v.toFixed(4))}), paired DeLong, p ${p3(c.pValue)}`,
          ] as [string, string],
        ]
      : []),
    ...(r.cohortTrend
      ? [["Older half against newer half", `p ${p3(r.cohortTrend.pValue)}`] as [string, string]]
      : []),
    ...(r.segments.some((s) => s.adjustedP !== null)
      ? [
          [
            "Groups",
            r.segments.length + r.segmentsLeftOut > 2
              ? "Each against the rest, on the logit scale, Holm-adjusted"
              : "One against the other, on the logit scale",
          ] as [string, string],
        ]
      : []),
    ["Smallest file judged", `${MIN_WINS} wins and ${MIN_LOSSES} losses`],
  ];
  return h(
    "section",
    { class: "wrap block last" },
    h(
      "div",
      { class: "block-text" },
      h("h2", null, "The statistics"),
      h("p", null, "For the person who will ask how this was worked out."),
    ),
    h(
      "div",
      { class: "block-body" },
      h(
        "dl",
        null,
        rows.map(([k, v]) => h("div", null, h("dt", null, k), h("dd", null, v))),
      ),
    ),
  );
}
