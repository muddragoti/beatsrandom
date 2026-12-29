// Makes the README pictures and the short film from the real production build. Needs Chrome, and ffmpeg for the film.
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { launchOptions, serve } from "../test/e2e/server.mjs";

const images = fileURLToPath(new URL("./images/", import.meta.url));
const site = await serve();
const browser = await chromium.launch(launchOptions);
const open = async (width, height, colorScheme, scale = 1.5) => {
  const page = await (
    await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, colorScheme })
  ).newPage();
  await page.goto(site.url);
  await page.waitForSelector("h1");
  return page;
};
const settle = (p) => p.waitForTimeout(1300);

let p = await open(1280, 800, "light");
await p.click('[data-example="coin-flip-score"]');
await p.waitForSelector(".verdict h1");
await settle(p);
await p.screenshot({ path: `${images}verdict.png` });
const simpler = p.locator(".block", { hasText: "Could something simpler" });
await simpler.scrollIntoViewIfNeeded();
const box = await simpler.boundingBox(),
  edge = 32;
await p.screenshot({
  path: `${images}simpler.png`,
  clip: { x: box.x - edge, y: box.y + 1, width: box.width + 2 * edge, height: box.height - 2 },
});
// For link previews. The next build puts it beside the page.
p = await open(1200, 630, "light", 1);
await p.click('[data-example="coin-flip-score"]');
await p.waitForSelector(".verdict h1");
await settle(p);
await p.screenshot({ path: fileURLToPath(new URL("../web/public/social.png", import.meta.url)) });
p = await open(1280, 800, "dark");
await p.click('[data-example="leaky-score"]');
await p.waitForSelector(".leaks");
await settle(p);
await p.screenshot({ path: `${images}dark.png` });
p = await open(390, 844, "light", 2);
await p.click('[data-example="working-score"]');
await p.waitForSelector(".verdict h1");
await settle(p);
await p.screenshot({ path: `${images}phone.png` });

const frames = mkdtempSync(join(tmpdir(), "beatsrandom-film-"));
p = await open(1120, 700, "light", 1);
let n = 0;
const shoot = async (count) => {
  for (let i = 0; i < count; i++)
    await p.screenshot({ path: join(frames, `${String(n++).padStart(4, "0")}.png`) });
};
await settle(p);
await shoot(10);
await p.click('[data-example="coin-flip-score"]');
await p.waitForSelector(".verdict h1");
await shoot(6);
await settle(p);
await shoot(18);
const glide = async (selector, steps = 12) => {
  const from = await p.evaluate(() => window.scrollY),
    to =
      from + (await p.evaluate((q) => document.querySelector(q).getBoundingClientRect().top - 40, selector));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    await p.evaluate((y) => window.scrollTo(0, y), from + (to - from) * (t * t * (3 - 2 * t)));
    await shoot(1);
  }
};
await glide(".reach");
await shoot(4);
await p.focus("#reach");
for (let i = 0; i < 20; i++) {
  await p.keyboard.press("ArrowRight");
  await shoot(1);
}
await shoot(8);
await glide(".block:has(.rules)");
await shoot(16);
await browser.close();
site.close();

const input = ["-loglevel", "error", "-y", "-framerate", "10", "-i", join(frames, "%04d.png")];
execFileSync("ffmpeg", [
  ...input,
  "-vf",
  "scale=900:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96[p];[b][p]paletteuse=dither=none",
  `${images}demo.gif`,
]);
execFileSync("ffmpeg", [
  ...input,
  "-c:v",
  "libx264",
  "-pix_fmt",
  "yuv420p",
  "-crf",
  "20",
  "-movflags",
  "+faststart",
  `${images}demo.mp4`,
]);
console.log(`${n} frames`);
