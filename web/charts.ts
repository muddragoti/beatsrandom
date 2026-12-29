import {
  between,
  capacityAt,
  picks,
  span,
  type AucResult,
  type Band,
  type CalibrationBin,
  type CapacityPoint,
} from "../src/core/index.js";
import { h, hideTip, int, pct, plural, s, showTip, withTip } from "./dom.js";

/** One hundred tries: a filled coin for each time the score picked the winner. */
export function coins(right: number, label: string, animate = false): HTMLElement {
  return h(
    "figure",
    { class: `coins${animate ? " deal" : ""}` },
    h(
      "div",
      { class: "coin-grid", role: "img", "aria-label": label },
      Array.from({ length: 100 }, (_, i) => h("i", { class: i < right ? "hit" : null, "--i": i })),
      h("b", { class: "coin-line" }),
    ),
    h(
      "figcaption",
      null,
      h("span", null, h("i", { class: "key hit" }), "The score picked the winner"),
      h("span", null, h("i", { class: "key dash" }), "Where a coin would stop"),
    ),
  );
}

export interface RangeRow {
  label: string;
  note?: string;
  result: AucResult | null;
  empty?: string;
  tone?: "plain";
  tip?: string[];
}

/** Dots with their likely range, on one shared 0 to 100 scale with the coin at 50. */
export function ranges(rows: RangeRow[]): HTMLElement {
  return h(
    "div",
    { class: "ranges" },
    h(
      "div",
      { class: "axis", "aria-hidden": "true" },
      h("span", null),
      h(
        "div",
        null,
        [0, 25, 50, 75, 100].map((t) => h("span", { "--x": t }, t === 50 ? "Coin 50" : t)),
      ),
      h("span", null),
    ),
    rows.map((r) => {
      const label = h("div", { class: "row-label" }, r.label, r.note ? h("small", null, r.note) : null);
      if (!r.result)
        return h(
          "div",
          { class: "range" },
          label,
          h("div", { class: "track" }, h("em", null, r.empty ?? "Too few results")),
          h("span", { class: "value" }, ""),
        );
      const x = r.result,
        a = picks(x.auc);
      return withTip(
        h(
          "div",
          { class: "range" },
          label,
          h(
            "div",
            { class: "track" },
            h("s", { "--a": x.low * 100, "--b": x.high * 100 }),
            h("i", { class: r.tone ?? null, "--x": x.auc * 100 }),
          ),
          h("span", { class: "value" }, a),
        ),
        [
          r.label,
          `Picks the winner ${a} times in 100`,
          `Likely range ${span(x.low, x.high)}`,
          ...(r.tip ?? []),
        ],
      );
    }),
  );
}

export function bandBars(bands: Band[], average: number): HTMLElement {
  const top = Math.max(...bands.map((b) => b.rate), average) * 1.02 || 1;
  return h(
    "div",
    { class: "bars", "--avg": (average / top) * 100 },
    h(
      "div",
      { class: "bars-head", "aria-hidden": "true" },
      h("span", null),
      h("div", null, h("span", { class: "avg-label" }, `Average ${pct(average)}`)),
      h("span", null),
    ),
    bands.map((b) =>
      withTip(
        h(
          "div",
          { class: "bar" },
          h("div", { class: "row-label" }, b.label),
          h("div", { class: "bar-track" }, h("i", { "--w": (b.rate / top) * 100 })),
          h("span", { class: "value" }, pct(b.rate, b.rate < 0.1 ? 1 : 0)),
        ),
        [
          b.label,
          `${int(b.wins)} won of ${plural(b.leads, "lead")}`,
          `Likely win rate ${between(b.low, b.high, pct)}`,
        ],
      ),
    ),
  );
}

const W = 640,
  H = 300,
  L = 58,
  R = 12,
  T = 12,
  B = 34;

/** Wins found against leads worked. Returns the chart and a function that moves its marker. */
export function capacityChart(
  curve: CapacityPoint[],
  wins: number,
  onPick: (share: number) => void,
): { el: HTMLElement; mark(share: number): void } {
  const x = (sh: number) => L + sh * (W - L - R),
    y = (w: number) => T + (1 - w / wins) * (H - T - B);
  const path = (f: (p: CapacityPoint) => number) =>
    curve.map((p, i) => `${i ? "L" : "M"}${x(p.share).toFixed(1)} ${y(f(p)).toFixed(1)}`).join("");
  const area = `${path((p) => p.high)}${[...curve]
    .reverse()
    .map((p) => `L${x(p.share).toFixed(1)} ${y(p.low).toFixed(1)}`)
    .join("")}Z`;
  const line = s("line", { class: "cross", y1: T, y2: H - B });
  const dot = s("circle", { class: "mark-score", r: 6 }),
    coin = s("circle", { class: "mark-coin", r: 5 });
  const svg = s(
    "svg",
    {
      viewBox: `0 0 ${W} ${H}`,
      class: "capacity",
      role: "img",
      "aria-label":
        "Wins found as reps work more leads, in score order and in random order. Use the slider above to read any point.",
    },
    [0, 0.25, 0.5, 0.75, 1]
      .map((t) => [
        s("line", { class: "grid", x1: L, x2: W - R, y1: y(wins * t), y2: y(wins * t) }),
        s("text", { x: L - 8, y: y(wins * t) + 4, "text-anchor": "end" }, pct(t)),
      ])
      .flat(),
    [0, 0.25, 0.5, 0.75, 1].map((t) =>
      s(
        "text",
        { x: x(t), y: H - 12, "text-anchor": t === 0 ? "start" : t === 1 ? "end" : "middle" },
        t === 1 ? "All leads" : pct(t),
      ),
    ),
    s("path", { class: "band", d: area }),
    s("path", { class: "coin", d: path((p) => p.random) }),
    s("path", { class: "score", d: path((p) => p.found) }),
    line,
    coin,
    dot,
  );
  const shareOf = (e: PointerEvent) => {
    const r = svg.getBoundingClientRect();
    return Math.min(1, Math.max(0, (((e.clientX - r.left) / r.width) * W - L) / (W - L - R)));
  };
  svg.addEventListener("pointermove", (e) => {
    const p = capacityAt(curve, shareOf(e));
    showTip(
      [
        `${int(p.leads)} leads worked (${pct(p.share)})`,
        `Your score: ${int(p.found)} wins, likely ${between(p.low, p.high, int)}`,
        `Random order: ${int(p.random)} wins`,
      ],
      e.clientX,
      e.clientY,
    );
    if (e.buttons) onPick(p.share);
  });
  svg.addEventListener("pointerdown", (e) => {
    onPick(shareOf(e));
  });
  svg.addEventListener("pointerleave", hideTip);
  return {
    el: h(
      "figure",
      { class: "chart" },
      h(
        "div",
        { class: "legend" },
        h("span", null, h("i", { class: "swatch score" }), "Score order"),
        h("span", null, h("i", { class: "swatch coin" }), "Random order"),
        h("span", null, h("i", { class: "swatch band" }), "Likely range"),
      ),
      svg,
      h("figcaption", null, "Share of all wins found, against share of leads worked"),
    ),
    mark(share) {
      const p = capacityAt(curve, share),
        at = x(share);
      line.setAttribute("x1", String(at));
      line.setAttribute("x2", String(at));
      for (const [c, v] of [
        [dot, p.found],
        [coin, p.random],
      ] as const) {
        c.setAttribute("cx", String(at));
        c.setAttribute("cy", String(y(v)));
      }
    },
  };
}

export function calibrationRows(bins: CalibrationBin[]): HTMLElement {
  return h(
    "div",
    { class: "ranges calib" },
    h(
      "div",
      { class: "axis", "aria-hidden": "true" },
      h("span", null),
      h(
        "div",
        null,
        [0, 25, 50, 75, 100].map((t) => h("span", { "--x": t }, `${t}%`)),
      ),
      h("span", null),
    ),
    bins.map((b) =>
      withTip(
        h(
          "div",
          { class: "range" },
          h("div", { class: "row-label" }, `Said ${pct(b.predicted)}`),
          h(
            "div",
            { class: "track" },
            h("s", { "--a": b.low * 100, "--b": b.high * 100 }),
            h("u", { "--x": b.predicted * 100 }),
            h("i", { "--x": b.observed * 100 }),
          ),
          h("span", { class: "value" }, pct(b.observed)),
        ),
        [
          `The score said ${pct(b.predicted)}`,
          `${pct(b.observed)} were won`,
          `Likely range ${between(b.low, b.high, pct)}, from ${plural(b.leads, "lead")}`,
        ],
      ),
    ),
  );
}
