// Walks the production build in a real browser: every example, every action, four widths, light and dark.
// Needs `npm run build` first and Chrome installed (or CHROME_PATH).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { EFFORT, ONE_SCORE, shareSvg } from "../../dist/core/share.js";
import { launchOptions, serve } from "./server.mjs";

const out = fileURLToPath(new URL("./out/", import.meta.url));
mkdirSync(out, { recursive: true });
const site = await serve();
const browser = await chromium.launch(launchOptions);
let failed = 0,
  passed = 0;
const check = (name, ok, more = "") => {
  if (ok) passed++;
  else {
    failed++;
    console.log(`FAIL ${name} ${more}`);
  }
};

async function open(width, theme, extra = {}) {
  const ctx = await browser.newContext({
    viewport: { width, height: width < 500 ? 812 : 900 },
    colorScheme: theme,
    acceptDownloads: true,
    ...extra,
  });
  const page = await ctx.newPage();
  const noise = [];
  page.on("console", (m) => {
    if (["error", "warning"].includes(m.type())) noise.push(m.text());
  });
  page.on("pageerror", (e) => noise.push(String(e)));
  await page.goto(site.url);
  await page.waitForSelector("h1");
  return { ctx, page, noise };
}
/** Every card there can be, without a font as from the terminal or with one as from the page: every headline and note in the source, with the longest figures. */
function everyCard(fontFace) {
  const read = (f) => readFileSync(new URL(`../../src/core/${f}.ts`, import.meta.url), "utf8");
  const quoted = (text) => [...text.matchAll(/"([A-Z][^"]+)"/g)].map((m) => m[1]);
  const titles = ["analyze", "select", "verdict"].flatMap((f) =>
    [...read(f).matchAll(/title(?::|\s*=)([^;]*?)(?:,\n|;)/g)].flatMap((m) => quoted(m[1])),
  );
  titles.push(EFFORT, ONE_SCORE);
  const notes = quoted(read("share").split("but: r.exceptions")[1].split("};")[0]);
  notes.push("Not for 12 of 40 groups of leads", "Except for the best-scored 10%");
  const some = {
    kind: "comfortable",
    picks: 88,
    range: "88 to 100",
    leads: 1234567,
    wins: 123456,
    topFifth: 88,
  };
  const all = [
    ...titles.map((title) => ({ title, but: "" })),
    ...notes.map((but) => ({ title: "Only just", but })),
  ];
  check(
    "the headlines were found",
    titles.length > 24 && notes.length > 8,
    `${titles.length} ${notes.length}`,
  );
  return all.flatMap((x) =>
    [null, 88].map((money) =>
      shareSvg({ ...some, ...x, money, dayOne: false }, { invented: true, fontFace }),
    ),
  );
}
/** Anything wider than the window, any clipped or squeezed text, any control too small to tap. */
const layout = (page) =>
  page.evaluate(() => {
    const bad = [],
      w = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > w)
      bad.push(`page is ${document.documentElement.scrollWidth} wide in ${w}`);
    for (const e of document.querySelectorAll("main *, header *")) {
      if (e.closest(".scroll, .sr, svg, details:not([open]) > :not(summary)")) continue;
      const r = e.getBoundingClientRect();
      if (r.width && (r.right > w + 1 || r.left < -1))
        bad.push(`${e.tagName}.${e.className} runs from ${Math.round(r.left)} to ${Math.round(r.right)}`);
      if (
        e.children.length === 0 &&
        e.textContent &&
        e.scrollWidth > e.clientWidth + 1 &&
        getComputedStyle(e).overflow !== "visible"
      )
        bad.push(`clipped: ${e.textContent.slice(0, 40)}`);
      if (
        e.matches("p, li") &&
        r.width &&
        r.width < 180 &&
        r.height > 6 * parseFloat(getComputedStyle(e).lineHeight)
      )
        bad.push(`squeezed to ${Math.round(r.width)}: ${e.textContent.slice(0, 40)}`);
      if (
        e.matches("button, select, summary, input[type=range], input[type=date]") &&
        r.height &&
        r.height < 22
      )
        bad.push(`small target: ${e.textContent.slice(0, 40)}`);
    }
    return [...new Set(bad)].slice(0, 5);
  });

const EXPECT = {
  "working-score": "Yes, it beats a coin",
  "coin-flip-score": "No better than a coin flip",
  "backwards-score": "Backwards, unless 1 is your best",
  "leaky-score": "Suspiciously good",
};
for (const width of [375, 768, 1366, 1920])
  for (const theme of ["light", "dark"]) {
    const at = `${width} ${theme}`;
    const { ctx, page, noise } = await open(width, theme);
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${out}start-${width}-${theme}.png`, fullPage: true });
    let bad = await layout(page);
    check(`${at} start layout`, !bad.length, bad.join("; "));
    for (const [key, title] of Object.entries(EXPECT)) {
      await page.click(`[data-example="${key}"]`);
      await page.waitForSelector(".verdict h1");
      check(
        `${at} ${key}`,
        (await page.textContent(".verdict h1")) === title,
        await page.textContent(".verdict h1"),
      );
      for (const d of await page.$$("details > summary")) await d.click();
      await page.waitForTimeout(1200);
      bad = await layout(page);
      check(`${at} ${key} layout`, !bad.length, bad.join("; "));
      for (const d of await page.$$("details[open] > summary")) await d.click();
      await page.screenshot({ path: `${out}${key}-${width}-${theme}.png`, fullPage: true });
      await page.click("text=Check another file");
    }
    check(`${at} console`, noise.length === 0, noise.slice(0, 3).join(" | "));
    await ctx.close();
  }

// On GitHub Pages the header has one more link. Here that address is answered from the local build.
for (const width of [320, 375, 768, 1366]) {
  const ctx = await browser.newContext({ viewport: { width, height: 812 } });
  await ctx.route("https://someone.github.io/beatsrandom/**", async (route) => {
    const path = new URL(route.request().url()).pathname.replace("/beatsrandom/", "");
    await route.fulfill({ response: await ctx.request.get(site.url + path) });
  });
  const page = await ctx.newPage();
  await page.goto("https://someone.github.io/beatsrandom/");
  await page.waitForSelector("h1");
  check(
    `${width} published page links to its source`,
    (await page.getAttribute("#source", "href")) === "https://github.com/someone/beatsrandom",
  );
  const [brand, source, theme] = await page.$$eval(".brand, #source, #theme", (all) =>
    all.map((e) => {
      const r = document.createRange();
      r.selectNodeContents(e);
      const b = r.getBoundingClientRect();
      return { left: b.left, right: b.right, middle: (b.top + b.bottom) / 2, lines: b.height };
    }),
  );
  check(
    `${width} published page header is one line`,
    brand.right + 8 <= source.left &&
      source.right + 8 <= theme.left &&
      theme.right <= width &&
      Math.abs(source.middle - theme.middle) < 3 &&
      Math.max(source.lines, theme.lines) < 30,
    JSON.stringify([brand, source, theme]),
  );
  const bad = await layout(page);
  check(`${width} published page layout`, !bad.length, bad.join("; "));
  await page.screenshot({ path: `${out}published-${width}.png` });
  await ctx.close();
}
// Every action, once, at desktop width.
{
  const { ctx, page, noise } = await open(1366, "light");
  await page.click('[data-example="working-score"]');
  await page.waitForSelector(".verdict h1");
  const say = () => page.textContent(".say");
  const before = await say();
  await page.focus("#reach");
  for (let i = 0; i < 10; i++) await page.keyboard.press("ArrowRight");
  check(
    "slider by keyboard changes the answer",
    (await say()) !== before && (await page.inputValue("#reach")) === "30",
  );
  await page.locator(".capacity").scrollIntoViewIfNeeded();
  const box = await page.locator(".capacity").boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 80);
  check("chart tooltip", (await page.textContent("#tip")).includes("leads worked"));
  await page.mouse.click(box.x + box.width / 2, box.y + 80);
  check(
    "clicking the chart moves the slider",
    Math.abs(Number(await page.inputValue("#reach")) - 47) < 6,
    await page.inputValue("#reach"),
  );
  await page.hover(".bar >> nth=0");
  check("bar tooltip", (await page.textContent("#tip")).includes("Likely win rate"));

  for (const [button, file, test] of [
    ["Download card", "lead-score-check.png", (b) => b.readUInt32BE(16) === 2400 && b.length > 60_000],
    [
      "Card as SVG",
      "lead-score-check.svg",
      (b) => b.toString().includes("Does our lead score") && !b.toString().includes("lead_score"),
    ],
    ["Full report", "lead-score-check.md", (b) => b.toString().startsWith("# Does our lead score")],
    ["Data as JSON", "lead-score-check.json", (b) => JSON.parse(b.toString()).version === 1],
  ]) {
    const [d] = await Promise.all([page.waitForEvent("download"), page.click(`button:text-is("${button}")`)]);
    const path = `${out}${file}`;
    await d.saveAs(path);
    check(button, d.suggestedFilename() === file && test(readFileSync(path)));
  }

  await page.click(".columns > summary");
  await page.selectOption('[data-role="score"]', { label: "employees" });
  await page.click("text=Check these columns");
  await page.waitForFunction(() =>
    document.querySelector(".columns summary")?.textContent.includes('"employees"'),
  );
  check("another score column gives another answer", (await page.textContent(".score-line strong")) !== "74");
  await page.click(".columns > summary");
  await page.selectOption('[data-role="outcome"]', { label: "demo_request" });
  await page.waitForFunction(() => document.querySelector(".each")?.textContent.includes("yes"));
  await page.click("text=Check these columns");
  await page.waitForFunction(() =>
    document.querySelector(".columns summary")?.textContent.includes('"demo_request"'),
  );
  check("another outcome column works", true);

  const was = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.click("#theme");
  const now = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.reload();
  await page.waitForSelector("h1");
  check(
    "theme button works and is remembered",
    was !== now && now === (await page.evaluate(() => getComputedStyle(document.body).backgroundColor)),
  );
  check("actions console", noise.length === 0, noise.slice(0, 3).join(" | "));
  await ctx.close();
}

// Files: a real upload, a small file, a wrong file, unknown columns, and a large file.
{
  const { ctx, page, noise } = await open(1366, "light");
  const give = (name, text) =>
    page.setInputFiles("#file", { name, mimeType: "text/csv", buffer: Buffer.from(text) });
  const again = () => page.click("text=Check another file");
  await give(
    "small.csv",
    "score,won\n" + Array.from({ length: 40 }, (_, i) => `${i},${i % 4 ? "no" : "yes"}`).join("\n"),
  );
  await page.waitForSelector(".verdict h1");
  check(
    "small file is refused a verdict",
    (await page.textContent(".verdict h1")) === "Not enough results yet" && !(await page.$(".score-line")),
  );
  await page.screenshot({ path: `${out}not-enough.png`, fullPage: true });
  let bad = await layout(page);
  check("not enough layout", !bad.length, bad.join("; "));
  await again();
  await give("book.xlsx", "PK\u0003\u0004zzzz");
  await page.waitForSelector(".problem");
  check(
    "damaged Excel file is explained",
    (await page.textContent(".problem")).includes("Excel workbook could not be read"),
  );
  await page.screenshot({ path: `${out}error.png` });
  await page.setInputFiles("#file", fileURLToPath(new URL("../fixtures/excel.xlsx", import.meta.url)));
  await page.waitForSelector(".verdict h1");
  check(
    "Excel file is read",
    (await page.textContent("main")).includes('Only "All & leads" was read') &&
      (await page.textContent("main")).includes("1 win and 1 loss"),
  );
  await again();
  await give(
    "odd.csv",
    "colour,shape\n" +
      Array.from({ length: 50 }, (_, i) => `${"red blue".split(" ")[i % 2]},round`).join("\n"),
  );
  await page.waitForSelector(".columns[open] .problem");
  check("unknown columns ask for a choice", true);
  await page.screenshot({ path: `${out}choose.png` });
  await again();
  // Two columns that could be the outcome and disagree: no verdict, and the choice is open.
  await give(
    "two.csv",
    "lead_score,converted,customer\n" +
      Array.from(
        { length: 600 },
        (_, i) =>
          `${i % 3 === 0 ? 40 + ((i * 7) % 60) : (i * 7) % 70},${i % 3 === 0 ? "yes" : "no"},${i % 5 === 0 ? "yes" : "no"}`,
      ).join("\n"),
  );
  await page.waitForSelector(".verdict h1");
  check(
    "two possible outcomes give no verdict",
    (await page.textContent(".verdict h1")) === "Which column says who was won?" &&
      !(await page.$(".score-line")) &&
      !(await page.$("meter")) &&
      !!(await page.$(".columns[open]")),
  );
  for (const width of [375, 1366]) {
    await page.setViewportSize({ width, height: 900 });
    bad = await layout(page);
    check(`no verdict layout ${width}`, !bad.length, bad.join("; "));
    await page.screenshot({ path: `${out}unclear-${width}.png`, fullPage: true });
  }
  await page.click("text=Check these columns");
  await page.waitForSelector(".score-line");
  check("choosing the outcome settles it", true);
  await again();
  // A HubSpot export: customers have a date, and only the status says who was lost.
  const status = (i) => (i % 3 === 1 ? "NO_SHOW" : i % 2 ? "OPEN_DEAL" : "IN_PROGRESS");
  await give(
    "hubspot.csv",
    "HubSpot Score,Became a Customer Date,Lead Status\n" +
      Array.from(
        { length: 600 },
        (_, i) => `${((i * 37) % 60) + (i % 3 === 1 ? 0 : 30)},${i % 3 ? "" : "2026-02-03"},${status(i)}`,
      ).join("\n"),
  );
  await page.waitForSelector(".verdict h1");
  check(
    "an unclear loss is asked about",
    (await page.textContent(".verdict h1")) === "Which leads were lost?" && !(await page.$(".score-line")),
  );
  await page.selectOption('[data-role="lostColumn"]', { label: "Lead Status" });
  await page.waitForFunction(() => document.querySelectorAll(".each select").length === 3);
  check(
    "nothing is preselected when no word there clearly means lost",
    (
      await page.$$eval(".each label", (x) =>
        x.map((l) => `${l.querySelector("span").firstChild.textContent}:${l.querySelector("select").value}`),
      )
    )
      .sort()
      .join() === "in_progress:out,no_show:out,open_deal:out",
  );
  await page.selectOption('.each label:has-text("no_show") select', "lost");
  for (const theme of ["light", "dark"])
    for (const width of [375, 1366]) {
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({ width, height: 900 });
      bad = await layout(page);
      check(`lost column layout ${width} ${theme}`, !bad.length, bad.join("; "));
      await page.screenshot({ path: `${out}lost-${width}-${theme}.png`, fullPage: true });
    }
  await page.emulateMedia({ colorScheme: "light" });
  await page.click("text=Check these columns");
  await page.waitForSelector(".score-line");
  check(
    "naming the column settles it",
    (await page.textContent(".columns summary")).includes('"Lead Status" for who was lost') &&
      (await page.textContent(".file-bar")).includes("400 of 600"),
    await page.textContent(".file-bar"),
  );
  await page.click(".columns > summary");
  await page.selectOption('[data-role="lostColumn"]', { value: "-2" });
  await page.waitForFunction(() => document.querySelectorAll(".each select").length === 0);
  await page.click("text=Check these columns");
  await page.waitForFunction(
    () =>
      document.querySelector(".file-bar").textContent.includes("600 rows used") &&
      !document.querySelector(".file-bar").textContent.includes("of"),
  );
  check("so does counting everyone else as lost", !!(await page.$(".score-line")));
  await again();
  // Today's scores have seen the sale. HubSpot's history file puts back those of the first day.
  const people = Array.from({ length: 600 }, (_, i) => ({
      id: 9000 + i,
      won: i % 3 === 0,
      first: (i * 37) % 60,
    })),
    dated = (i, d) => new Date(Date.UTC(2026, 0, 5 + (i % 90) + d)).toISOString().slice(0, 10);
  await give(
    "contacts.csv",
    "Record ID,Contact Score,Fit Model,Outcome,Create Date,Close Date\n" +
      people
        .map((p, i) =>
          [
            p.id,
            p.first + (p.won ? 58 : 0),
            (i * 53) % 100,
            p.won ? "Won" : "Lost",
            dated(i, 0),
            dated(i, 21),
          ].join(),
        )
        .join("\n"),
  );
  await page.waitForSelector(".verdict h1");
  if (await page.$(".columns[open]")) {
    await page.selectOption('[data-role="score"]', { label: "Contact Score" });
    await page.click("text=Check these columns");
  }
  await page.waitForSelector(".rebuild");
  check(
    "no pay-off is shown for a score that knew the answer",
    !(await page.$("#reach")) && !!(await page.$(".rebuild")),
  );
  await page.click(".rebuild > summary");
  await page.setInputFiles("#history", {
    name: "no.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Record ID,Value\n1,2\n3,4"),
  });
  await page.waitForSelector(".rebuild .problem:not([hidden])");
  check(
    "a wrong history file is explained in place",
    (await page.textContent(".rebuild .problem")).includes("a date for each score"),
  );
  for (const theme of ["light", "dark"])
    for (const width of [375, 1366]) {
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({ width, height: 900 });
      bad = await layout(page);
      check(`history layout ${width} ${theme}`, !bad.length, bad.join("; "));
      await page.waitForTimeout(300); // colours fade when the theme changes
      await page.locator(".rebuild").scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${out}history-${width}-${theme}.png` });
    }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setInputFiles("#history", {
    name: "history.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "Record ID,Value,Updated,Value,Updated\n" +
        people
          .map((p, i) =>
            [
              p.id,
              ...(p.won ? [p.first + 58, `${dated(i, 20)} 09:00`] : []),
              p.first,
              `${dated(i, 0)} 09:00`,
              ...(p.won ? [] : ["", ""]),
            ].join(),
          )
          .join("\n"),
    ),
  });
  await page.waitForFunction(() =>
    document.querySelector(".verdict")?.textContent.includes("Day-one scores."),
  );
  check(
    "the history file changes the answer",
    Math.abs(Number(await page.textContent(".score-line strong")) - 50) < 6 && !(await page.$(".rebuild")),
    await page.textContent(".score-line strong"),
  );
  await page.click(".columns > summary");
  await page.selectOption('[data-role="versus"]', { label: "Fit Model" });
  await page.click("text=Check these columns");
  await page.waitForSelector('h2:text-is("Which score is better?")');
  check(
    "a second score is compared, and the history still counts",
    (await page.textContent(".verdict")).includes("Day-one scores."),
  );
  for (const theme of ["light", "dark"])
    for (const width of [375, 1366]) {
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({ width, height: 900 });
      bad = await layout(page);
      check(`comparison layout ${width} ${theme}`, !bad.length, bad.join("; "));
      await page.screenshot({ path: `${out}versus-${width}-${theme}.png`, fullPage: true });
    }
  await page.emulateMedia({ colorScheme: "light" });
  check(
    "no winner is named between day one and today",
    (await page.textContent("main")).includes("This is not a fair race, so no winner is named."),
  );
  await page.click(".columns > summary");
  await page.selectOption('[data-role="score"]', { label: "Fit Model" });
  await page.selectOption('[data-role="versus"]', { label: "Contact Score" });
  await page.click("text=Check these columns");
  await page.waitForFunction(() =>
    document.querySelector(".verdict")?.textContent.includes('The history file belongs to "Contact Score"'),
  );
  check("another score can be chosen, and the history file is not used for it", !(await page.$("#today")));
  await page.click(".columns > summary");
  await page.selectOption('[data-role="score"]', { label: "Contact Score" });
  await page.selectOption('[data-role="versus"]', { label: "None" });
  await page.click("text=Check these columns");
  await page.click("#today");
  await page.waitForSelector(".rebuild");
  check(
    "today's scores can be used again",
    !(await page.textContent(".verdict")).includes("Day-one scores.") &&
      Number(await page.textContent(".score-line strong")) > 85,
  );
  await again();
  // A column of the user's own entities is taken for the lead's company, until somebody says that there is none.
  const entity = Array.from({ length: 900 }, (_, i) => {
    const q = (i * 37) % 100;
    return `${q},${(i * 61) % 100 < 5 + q / 2 ? "Won" : "Lost"},${["Acme US", "Acme EU", "Acme APAC"][i % 3]},${["Demo request", "Cold list"][q + (i % 7) * 8 > 70 ? 0 : 1]}`;
  });
  await page.setInputFiles("input[type=file]", {
    name: "entities.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(["Lead Score,Status,Company,Lead Source", ...entity].join("\n")),
  });
  await page.waitForFunction(() =>
    document.querySelector(".verdict")?.textContent.includes("Not enough companies yet"),
  );
  await page.click(".columns > summary");
  const company = page.locator('[data-role="company"]');
  check(
    "the column of companies is looked for by its name",
    (await company.evaluate((x) => x.selectedOptions[0].text)) === "Found by its name",
  );
  await company.selectOption({ label: "None" });
  await page.click("text=Check these columns");
  await page.waitForFunction(() => document.querySelector(".verdict h1")?.textContent.startsWith("Yes"));
  await page.click(".columns > summary");
  check(
    "a file without companies can be judged",
    (await company.evaluate((x) => x.selectedOptions[0].text)) === "None",
  );
  await page.screenshot({ path: `${out}company-choice.png`, fullPage: true });
  await again();
  // Two score columns that disagree: the same, and choosing one gives its answer.
  const twoScores = (name) =>
    `${name},Credit Rating,Outcome\n` +
    Array.from(
      { length: 600 },
      (_, i) => `${((i * 7) % 70) + (i % 3 ? 0 : 30)},${300 + ((i * 37) % 501)},${i % 3 ? "Lost" : "Won"}`,
    ).join("\n");
  await give("scores.csv", twoScores("Score"));
  await page.waitForSelector(".verdict h1");
  check(
    "two possible scores give no verdict",
    (await page.textContent(".verdict h1")) === "Which column is your lead score?" &&
      !(await page.$(".score-line")) &&
      !!(await page.$(".columns[open]")),
  );
  for (const theme of ["light", "dark"])
    for (const width of [375, 1366]) {
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({ width, height: 900 });
      bad = await layout(page);
      check(`two scores layout ${width} ${theme}`, !bad.length, bad.join("; "));
      await page.screenshot({ path: `${out}two-scores-${width}-${theme}.png`, fullPage: true });
    }
  await page.emulateMedia({ colorScheme: "light" });
  await page.selectOption('[data-role="score"]', { label: "Credit Rating" });
  await page.click("text=Check these columns");
  await page.waitForSelector(".score-line");
  check(
    "choosing the score settles it",
    (await page.textContent(".columns summary")).includes('"Credit Rating" as the score'),
    await page.textContent(".columns summary"),
  );
  await again();
  await give("named.csv", twoScores("Lead Score"));
  await page.waitForSelector(".score-line");
  check(
    "a column called lead score is used, and the other is named",
    (await page.textContent(".notes")).includes('"Credit Rating" would give a different answer'),
    await page.textContent(".notes"),
  );
  await page.setViewportSize({ width: 375, height: 900 });
  if (await page.$(".notes summary")) await page.click(".notes summary");
  bad = await layout(page);
  check("the note fits a phone", !bad.length, bad.join("; "));
  await page.screenshot({ path: `${out}named-375.png`, fullPage: true });
  await page.setViewportSize({ width: 1366, height: 900 });
  await again();
  let seed = 1;
  const dice = (n) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  // Open deals beside a plain "no", sixteen groups, and dates: each must be said on the page.
  await give(
    "deals.csv",
    "Lead Score,Closed,Won,Create Date,Last Activity Date,Lead Source\n" +
      Array.from(
        { length: 4000 },
        (_, i) =>
          `${dice(70) + (i % 5 ? 0 : 25)},${i % 5 && i % 2 ? 0 : 1},${i % 5 ? 0 : 1},2025-0${1 + dice(9)}-01,2026-01-0${1 + dice(9)},Source ${1 + dice(16)}`,
      ).join("\n"),
  );
  await page.waitForSelector(".score-line");
  check(
    "open deals are left out by the closed column",
    (await page.textContent(".notes")).includes('1,600 rows left out: still open, going by "Closed"'),
    await page.textContent(".notes"),
  );
  check(
    "the date used is named",
    (await page.textContent(".columns summary")).includes('"Create Date" as the date created'),
  );
  check(
    "every group is listed",
    (await page.locator(".block", { hasText: "Does it work for every group?" }).locator(".range").count()) ===
      16,
  );
  for (const theme of ["light", "dark"])
    for (const width of [375, 1366]) {
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({ width, height: 900 });
      bad = await layout(page);
      check(`deals layout ${width} ${theme}`, !bad.length, bad.join("; "));
      await page.screenshot({ path: `${out}deals-${width}-${theme}.png`, fullPage: true });
    }
  await page.emulateMedia({ colorScheme: "light" });
  await again();
  const both = async (name) => {
    for (const theme of ["light", "dark"])
      for (const width of [375, 1366]) {
        await page.emulateMedia({ colorScheme: theme });
        await page.setViewportSize({ width, height: 900 });
        await page.waitForTimeout(300);
        bad = await layout(page);
        check(`${name} layout ${width} ${theme}`, !bad.length, bad.join("; "));
        await page.screenshot({ path: `${out}${name}-${width}-${theme}.png`, fullPage: true });
      }
    await page.emulateMedia({ colorScheme: "light" });
  };
  // A score that was replaced: nothing before the summer, then a good one. The way out is a date, and it is on the page.
  const day = (n) => new Date(Date.UTC(2025, 0, 1) + n * 864e5).toISOString().slice(0, 10);
  await give(
    "replaced.csv",
    "Lead Score,Outcome,Created Date\n" +
      Array.from(
        { length: 3000 },
        (_, i) =>
          `${dice(70) + (i % 3 || i < 1500 ? (i < 1500 && i % 3 ? 12 : 0) : 25)},${i % 3 ? "Lost" : "Won"},${day(i / 5)}`,
      ).join("\n"),
  );
  await page.waitForSelector(".verdict h1");
  check(
    "a replaced score is not given one verdict",
    (await page.textContent(".verdict h1")) === "The score changed over time" &&
      (await page.locator(".block", { hasText: "Is it holding up over time?" }).count()) === 1,
    await page.textContent(".verdict h1"),
  );
  await both("replaced");
  await page.fill('[data-role="since"]', day(300));
  await page.click("text=Check these columns");
  await page.waitForSelector(".score-line");
  check(
    "leaving out older leads settles it",
    (await page.textContent(".verdict h1")).startsWith("Yes") &&
      (await page.textContent(".next")).includes("Call the best-scored leads first") &&
      (await page.textContent(".notes")).includes("created before the day you chose"),
    await page.textContent(".verdict h1"),
  );
  await again();
  // Reps called high scores first, and the score knows nothing else. Four contacts for each company.
  await give(
    "called.csv",
    "Lead Score,Outcome,Calls Made,Company\n" +
      Array.from({ length: 3000 }, (_, i) => {
        const s = dice(100),
          called = dice(100) < s;
        return `${s},${called && dice(3) === 0 ? "Won" : "Lost"},${called ? 1 + dice(4) : 0},Firm ${i % 750}`;
      }).join("\n"),
  );
  await page.waitForSelector(".score-line");
  check(
    "leads that nobody called do not make a score look good",
    (await page.textContent(".verdict h1")) === "It follows who was called, not who buys" &&
      /The [\d,]+ leads come from \d+ companies/.test(await page.textContent(".notes")),
    await page.textContent(".verdict h1"),
  );
  await both("called");
  await again();
  // Half the losses are bad fits with low scores. Among the rest the score knows nothing.
  await give(
    "fits.csv",
    "Lead Score,Lead Status\n" +
      Array.from({ length: 1500 }, (_, i) => {
        const junk = i % 5 > 2;
        return `${dice(50) + (junk ? 0 : 40)},${junk ? "Unqualified" : i % 5 ? "Lost" : "Customer"}`;
      }).join("\n"),
  );
  await page.waitForSelector(".score-line");
  check(
    "bad fits do not flatter a score",
    (await page.textContent("h1")) === "It spots bad fits, not buyers",
    await page.textContent("h1"),
  );
  check(
    "the values that counted are shown",
    /Counted as won: "Customer" \(300\).*Counted as lost: "Lost" \(600\)/.test(
      await page.textContent(".counted"),
    ),
    await page.textContent(".counted"),
  );
  await both("fits");
  await again();
  // The score fails for one source and misses the large deals, and "no" is all that marks the losses.
  await give(
    "money.csv",
    "Lead Score,Won,Lead Source,Amount\n" +
      Array.from({ length: 3000 }, () => {
        const won = dice(10) < 3,
          poor = dice(10) < 4,
          large = dice(10) === 0;
        return `${dice(60) + (won && !poor && !large ? 35 : 0)},${won ? "Yes" : "No"},${poor ? "Paid Social" : "Referral"},${large ? 90000 : 1000}`;
      }).join("\n"),
  );
  await page.waitForSelector(".score-line");
  check(
    "a group that the score fails is in the verdict",
    (await page.textContent("h1")) === "Yes, but not for every group" &&
      (await page.textContent(".lede")).includes("Paid Social ("),
    await page.textContent(".verdict-text"),
  );
  check(
    "what the answer rests on stands beside it",
    (await page.textContent(".caveat")).includes('Every "No" in "Won" was counted as lost'),
  );
  check(
    "the share of the money is shown",
    /hold \d+% of the money won/.test(await page.textContent(".money")),
  );
  const [card] = await Promise.all([page.waitForEvent("download"), page.click("text=Card as SVG")]);
  const svg = readFileSync(await card.path(), "utf8");
  check("the card brings its own font", svg.includes("@font-face"));
  // That font is on the page as well, under a longer name. A card from the terminal has none, so the computer picks
  // one. Verdana is as wide as the usual one on Linux.
  const bare = svg.replace(/<style>.*?<\/style>/s, ""),
    named = (text, font) => text.replace(/font-family="[^"]*"/, `font-family="${font}"`);
  const cards = [
    named(bare, "Gabarito Variable"),
    ...everyCard("/**/").map((c) => named(c.replace("<style>/**/</style>", ""), "Gabarito Variable")),
    ...everyCard("").flatMap((c) => [c, named(c, "Verdana, DejaVu Sans")]),
  ];
  const spill = await page.evaluate(async (texts) => {
    await document.fonts.load('700 20px "Gabarito Variable"');
    return texts.flatMap((text) => {
      const box = document.createElement("div");
      box.innerHTML = text;
      document.body.append(box);
      const found = [...box.querySelectorAll("text")].map((t) => [
        t.textContent,
        t.getBBox(),
        t.getAttribute("y"),
      ]);
      const out = found
        .filter(([, b]) => b.x + b.width > (b.x < 640 ? 648 : 1190))
        .map(([t, b]) => `${t} ends at ${Math.round(b.x + b.width)}`);
      for (const [t, a, y] of found)
        for (const [u, b, z] of found)
          if (a.x < b.x && a.x + a.width > b.x && y === z) out.push(`${t} runs into ${u}`);
      box.remove();
      return out;
    });
  }, cards);
  check("the text on every card stays in its place", !spill.length, [...new Set(spill)].join("; "));
  await both("money");
  await page.setViewportSize({ width: 1366, height: 900 });
  await again();
  // A column of dates can mark the losses. Its name does not say so here, so a person picks it.
  await give(
    "dates.csv",
    "Lead Score,Date Won,Ended\n" +
      Array.from(
        { length: 900 },
        (_, i) =>
          `${dice(60) + (i % 3 ? 0 : 20)},${i % 3 ? "" : "2026-02-03"},${i % 3 === 1 ? "2026-02-04" : ""}`,
      ).join("\n"),
  );
  await page.waitForSelector(".score-line");
  if (!(await page.locator(".columns[open]").count())) await page.click(".columns summary");
  await page.selectOption("[data-role=lostColumn]", { label: "Ended" });
  await page.waitForSelector('text=Any value in "Ended" means lost');
  await page.screenshot({ path: `${out}lost-dates.png`, fullPage: true });
  await page.click("text=Check these columns");
  await page.waitForFunction(() => document.querySelector(".counted")?.textContent.includes('in "Ended"'));
  check(
    "a column of dates can mark the losses",
    (await page.textContent(".counted")).includes('any value (300) in "Ended"'),
    await page.textContent(".counted"),
  );
  await again();
  // Wins take two months and most leads are newer than that.
  const on = (d) => new Date(Date.UTC(2026, 0, 1) + d * 864e5).toISOString().slice(0, 10);
  await give(
    "new.csv",
    "created_date,score,won,won_date\n" +
      Array.from({ length: 1500 }, (_, i) => {
        const d = i / 10,
          s = (i * 37) % 101,
          w = (i * 53) % 101 < s * 0.6 && d + 60 <= 150;
        return `${on(d)},${s},${w ? "Yes" : "No"},${w ? on(d + 60) : ""}`;
      }).join("\n"),
  );
  await page.waitForSelector(".score-line");
  check(
    "newest leads are set aside, in plain sight",
    (await page.textContent(".verdict")).includes("Newest leads left out"),
  );
  for (const width of [375, 1366]) {
    await page.setViewportSize({ width, height: 900 });
    bad = await layout(page);
    check(`set aside layout ${width}`, !bad.length, bad.join("; "));
    await page.screenshot({ path: `${out}set-aside-${width}.png`, fullPage: true });
  }
  await again();
  const names = Array.from(
    { length: 100_000 },
    (_, i) =>
      `person${i}@example.invalid,${(i * 7919) % 101},${(i * 104729) % 10 < 2 ? "Won" : "Lost"},2025-${String(1 + (i % 12)).padStart(2, "0")}-01`,
  );
  const t0 = Date.now();
  await give("big.csv", "email,lead_score,status,created_date\n" + names.join("\n"));
  await page.waitForSelector(".busy", { timeout: 5000 });
  const alive = await page.evaluate(
    () =>
      new Promise((r) => {
        const t = performance.now();
        requestAnimationFrame(() => requestAnimationFrame(() => r(performance.now() - t)));
      }),
  );
  await page.waitForSelector(".verdict h1", { timeout: 60_000 });
  console.log(
    `100,000 rows: ${((Date.now() - t0) / 1000).toFixed(1)} s, page answered in ${Math.round(alive)} ms while working`,
  );
  check("page stays responsive on a large file", alive < 200, `${alive} ms`);
  check("files console", noise.length === 0, noise.slice(0, 3).join(" | "));
  await ctx.close();
}

// The privacy promise.
{
  const { ctx, page } = await open(1366, "light");
  await page.click('[data-example="leaky-score"]');
  await page.waitForSelector(".verdict h1");
  const n = site.hits.length;
  const tries = await page.evaluate(async () => {
    // Only the browser saying "refused by policy" counts. A request that fails for another reason proves nothing.
    const refused = (directive, act) =>
      new Promise((res) => {
        const heard = (e) => {
          if (e.effectiveDirective === directive) {
            document.removeEventListener("securitypolicyviolation", heard);
            res("blocked");
          }
        };
        document.addEventListener("securitypolicyviolation", heard);
        act();
        setTimeout(() => res("not refused"), 1000);
      });
    const image = (src) => () => {
      new Image().src = src;
    };
    return {
      fetch: await refused("connect-src", () => {
        fetch("/leak?x=1").catch(() => {});
      }),
      beacon: await refused("connect-src", () => {
        navigator.sendBeacon("/leak?x=2", "x");
      }),
      image: await refused("img-src", image("https://example.invalid/leak.png")),
      ownImage: await refused("img-src", image("/leak.png?x=3")),
      form: await refused("form-action", () => {
        const f = document.createElement("form");
        f.action = "/leak";
        f.method = "post";
        document.body.append(f);
        f.submit();
      }),
    };
  });
  check(
    "the browser blocks every way out",
    Object.values(tries).every((v) => v === "blocked"),
    JSON.stringify(tries),
  );
  check(
    "nothing reached the server",
    !site.hits.slice(n).some((p) => p.includes("leak")),
    site.hits.slice(n).join(),
  );
  await ctx.close();
}

// The page keeps working when the connection goes: an example, a file and the share card, none of them opened before.
{
  const { ctx, page, noise } = await open(1366, "light");
  await page.waitForLoadState("networkidle");
  await ctx.setOffline(true);
  const n = site.hits.length;
  check("the browser is really offline", await page.evaluate(() => !navigator.onLine));
  await page.click('[data-example="backwards-score"]');
  await page.waitForSelector(".verdict h1", { timeout: 10_000 }).catch(() => {});
  check(
    "an example opens offline",
    (await page.textContent("h1")) === EXPECT["backwards-score"],
    await page.textContent("h1"),
  );
  await page.click("text=Check another file");
  await page.setInputFiles("#file", {
    name: "mine.csv",
    mimeType: "text/csv",
    buffer: readFileSync(new URL("../../demo/working-score.csv", import.meta.url)),
  });
  await page.waitForSelector(".verdict h1", { timeout: 10_000 }).catch(() => {});
  check(
    "a file gets a verdict offline",
    (await page.textContent("h1")) === EXPECT["working-score"],
    await page.textContent("h1"),
  );
  const [d] = await Promise.all([
    page.waitForEvent("download", { timeout: 10_000 }),
    page.click('button:text-is("Download card")'),
  ]).catch(() => [null]);
  check("the card is made offline", d?.suggestedFilename() === "lead-score-check.png");
  check(
    "nothing was asked of the server offline",
    site.hits.length === n && noise.length === 0,
    [...site.hits.slice(n), ...noise].join(" | "),
  );
  await ctx.close();
}

// The tab icon must survive the same policy. It is checked as a picture, because a headless browser does not draw tabs.
{
  const { ctx, page, noise } = await open(1366, "light");
  const size = await page.evaluate(
    () =>
      new Promise((res) => {
        const i = new Image();
        i.onload = () => res(i.naturalWidth);
        i.onerror = () => res(0);
        i.src = document.querySelector("link[rel=icon]").href;
      }),
  );
  check("the icon loads", size > 0 && noise.length === 0, noise.join());
  await ctx.close();
}

// Keyboard only, and reduced motion.
{
  const { ctx, page } = await open(1366, "light", { reducedMotion: "reduce" });
  check(
    "no animation when reduced motion is asked for",
    await page.evaluate(() => document.getAnimations().length === 0),
  );
  await page.keyboard.press("Tab");
  check("skip link comes first", (await page.evaluate(() => document.activeElement.className)) === "skip");
  for (let i = 0; i < 12 && !(await page.evaluate(() => document.activeElement?.dataset?.example)); i++)
    await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".verdict h1");
  check(
    "an example opens by keyboard, and focus moves to the result",
    (await page.evaluate(() => document.activeElement.id)) === "main",
  );
  await ctx.close();
}

await browser.close();
site.close();
writeFileSync(`${out}result.txt`, `${passed} passed, ${failed} failed\n`);
console.log(`${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
