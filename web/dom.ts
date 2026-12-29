type Child = Node | string | number | null | undefined | false;
type Props = Record<string, string | number | boolean | null | undefined | ((e: never) => void)>;

/** Makes an element. Keys starting with "on" are listeners, keys starting with "--" are CSS variables. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props | null,
  ...kids: (Child | Child[])[]
): HTMLElementTagNameMap[K] {
  return fill(document.createElement(tag), props, kids);
}
export function s<K extends keyof SVGElementTagNameMap>(
  tag: K,
  props: Props | null,
  ...kids: (Child | Child[])[]
): SVGElementTagNameMap[K] {
  return fill(document.createElementNS("http://www.w3.org/2000/svg", tag), props, kids);
}
function fill<E extends HTMLElement | SVGElement>(el: E, props: Props | null, kids: (Child | Child[])[]): E {
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === null || v === undefined || v === false) continue;
    if (typeof v === "function") el.addEventListener(k.slice(2), v as unknown as EventListener);
    else if (k.startsWith("--")) el.style.setProperty(k, String(v));
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of kids.flat())
    if (c !== null && c !== undefined && c !== false) el.append(typeof c === "number" ? String(c) : c);
  return el;
}

export const int = (n: number): string => Math.round(n).toLocaleString("en-US");
export const pct = (n: number, d = 0): string => `${(n * 100).toFixed(d)}%`;
export const plural = (n: number, one: string, many = `${one}s`): string =>
  `${int(n)} ${Math.round(n) === 1 ? one : many}`;

const tip = (): HTMLElement => document.getElementById("tip")!;
/** Shows the lines beside a point, kept inside the window. */
export function showTip(lines: string[], x: number, y: number): void {
  const t = tip();
  t.replaceChildren(...lines.map((l, i) => h("div", i === 0 ? { class: "tip-head" } : null, l)));
  t.hidden = false;
  const r = t.getBoundingClientRect(),
    w = document.documentElement.clientWidth;
  t.style.left = `${Math.min(w - r.width - 8, Math.max(8, x - r.width / 2))}px`;
  t.style.top = `${y - r.height - 12 < 8 ? y + 18 : y - r.height - 12}px`;
}
export const hideTip = (): void => {
  tip().hidden = true;
};
/** Gives an element a tooltip on hover, focus and touch. */
export function withTip<E extends HTMLElement | SVGElement>(el: E, lines: string[]): E {
  el.setAttribute("tabindex", "0");
  el.setAttribute("aria-label", lines.join(". "));
  el.addEventListener("pointermove", (e) => {
    showTip(lines, (e as PointerEvent).clientX, (e as PointerEvent).clientY);
  });
  el.addEventListener("pointerleave", hideTip);
  el.addEventListener("focus", () => {
    if (el.matches(":focus-visible")) {
      const r = el.getBoundingClientRect();
      showTip(lines, r.left + r.width / 2, r.top);
    }
  });
  el.addEventListener("blur", hideTip);
  return el;
}
export function table(head: string[], rows: (string | number)[][]): HTMLElement {
  return h(
    "div",
    { class: "scroll", tabindex: "0", role: "region", "aria-label": "Table" },
    h(
      "table",
      null,
      h(
        "thead",
        null,
        h(
          "tr",
          null,
          head.map((x, i) => h("th", { scope: "col", class: i ? "num" : null }, x)),
        ),
      ),
      h(
        "tbody",
        null,
        rows.map((r) =>
          h(
            "tr",
            null,
            r.map((c, i) => (i ? h("td", { class: "num" }, c) : h("th", { scope: "row" }, c))),
          ),
        ),
      ),
    ),
  );
}
export const asTable = (head: string[], rows: (string | number)[][]): HTMLElement =>
  h("details", { class: "as-table" }, h("summary", null, "Show as a table"), table(head, rows));
