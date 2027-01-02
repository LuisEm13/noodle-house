// Run after build:demo. Only the isolated, temporary browser context gets the zoom extension.
import { chromium } from "playwright";
import { preview } from "vite";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { auditDialogs } from "./layout-dialogs.mjs";
import assert from "node:assert/strict";
const flags = new Set(process.argv.slice(2));
const dialogs = flags.has("--dialogs");
const baseline = flags.has("--baseline"),
  live = flags.has("--live"),
  login = flags.has("--login");
const dir = resolve("test-results/layout-zoom");
const output =
  "test-results/" +
  (baseline
    ? "before"
    : dialogs
      ? "dialogs"
      : live
        ? "live-layout"
        : login
          ? "login-layout"
          : "layout");
for (const path of [dir, output]) mkdirSync(path, { recursive: true });
writeFileSync(
  dir + "/manifest.json",
  JSON.stringify({
    name: "Layout testing",
    version: "1.0",
    manifest_version: 3,
    background: { service_worker: "worker.js" },
  }),
);
writeFileSync(
  dir + "/worker.js",
  "chrome.runtime.onInstalled.addListener(()=>{});",
);
const server = live
  ? null
  : await preview({
      mode: login ? "production" : "hosted-demo",
      preview: {
        host: "127.0.0.1",
        port: login ? 5423 : 5422,
        strictPort: true,
      },
    });
const ctx = await chromium.launchPersistentContext("", {
  channel: process.env.BROWSER_CHANNEL || "msedge",
  headless: true,
  ignoreDefaultArgs: ["--disable-extensions"],
  args: [
    "--disable-extensions-except=" + dir,
    "--load-extension=" + dir,
    "--use-fake-device-for-media-stream",
  ],
});
const page = ctx.pages()[0];
page.setDefaultTimeout(45000);
const zoomer =
  ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
const base = live
  ? "https://noodle-house-one.vercel.app/"
  : login
    ? "http://127.0.0.1:5423/"
    : "http://127.0.0.1:5422/";
const failed = [],
  log = [];
page.on("pageerror", (e) => failed.push(e.message));
const settle = async () =>
  page.evaluate(
    () =>
      new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => r(true))),
      ),
  );
const shot = async (n) =>
  page.screenshot({
    path: output + "/" + n + ".png",
    animations: "disabled",
    fullPage: !dialogs,
  });
const btn = (n) => page.getByRole("button", { name: n, exact: true }).first();
async function check(route, size, zoom) {
  const problems = await page.evaluate(() => {
    const issues = new Set(),
      w = document.documentElement.clientWidth;
    const label = (e) =>
      e.localName + "." + [...e.classList].slice(0, 2).join(".");
    const visible = (e) => e.offsetWidth > 0 && e.offsetHeight > 0;
    const bounds = (e) => e.getBoundingClientRect();
    if (document.documentElement.scrollWidth > w + 1)
      issues.add("page +" + (document.documentElement.scrollWidth - w));
    for (const e of document.querySelectorAll(
      "aside,nav,nav a,.sidebarFoot,.profile,.top,.modal,.login,.panel,.row,.tag,.stat,.monthGrid,.staffPerson,.fields,.chips,.legend,.cart,.totals,.totals>div,.gridAuto,.actions,.toolbar,.heading,.staffPair,button,h1,h2,h3,td,.btn,.dishRow,.shiftDetails,.payRow,.staffPerson>div,.stats,.dashGrid,.demoNotice,.product",
    )) {
      if (!visible(e)) continue;
      const b = bounds(e);
      if (!e.closest(".scroller,aside") && (b.left < -1 || b.right > w + 1))
        issues.add("outside " + label(e));
      if (e.scrollWidth > e.clientWidth + 2) issues.add("overflow " + label(e));
      if (
        e.matches("button,nav a,.tag,.profile,.top,h1,h2,h3") &&
        e.scrollHeight > e.clientHeight + 2
      )
        issues.add("height " + label(e));
      if (
        e.matches(
          ".top,.row,.staffPerson,.toolbar,.actions,.legend,nav a,.fields,.chips,.stats,.dashGrid,.staffPair,.totals,.gridAuto,.shiftDetails,.monthGrid,.sidebarFoot",
        )
      ) {
        const kids = [...e.children]
          .filter(
            (c) =>
              c.getClientRects().length &&
              getComputedStyle(c).position !== "absolute",
          )
          .map(bounds);
        if (!e.matches(".monthGrid"))
          for (let j = 1; j < kids.length; j++)
            for (let k = 0; k < j; k++) {
              const a = kids[j],
                b = kids[k];
              if (
                Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 &&
                Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2
              )
                issues.add("overlap " + label(e));
            }
      }
    }
    for (const box of document.querySelectorAll(".plot, .donut, .reportPlot")) {
      if (!visible(box)) continue;
      const frame = bounds(box);
      for (const text of box.querySelectorAll("svg text")) {
        const t = bounds(text);
        if (
          t.width &&
          (t.left < frame.left - 2 ||
            t.right > frame.right + 2 ||
            t.bottom > frame.bottom + 2 ||
            t.top < frame.top - 2)
        )
          issues.add("chart label " + text.textContent);
      }
    }
    return { w, ratio: devicePixelRatio, issues: [...issues] };
  });
  const result = { route, size, zoom, ...problems };
  if (Math.abs(problems.ratio - zoom) > 0.01)
    problems.issues.push("zoom did not apply");
  log.push(result);
  if (problems.issues.length) failed.push(result);
}
try {
  await page.goto(base);
  await page.locator("h1").first().waitFor({ timeout: 90000 });
  await page.evaluate(() => document.fonts.ready);
  const routes = login
    ? ["Sign in", "Forgot password"]
    : await page.locator("nav a span").allTextContents();
  if (!login && !baseline) {
    await page.setViewportSize({ width: 1280, height: 850 });
    await page.locator(".spark svg").first().waitFor();
    for (let i = 0; i < 6; i++) {
      await btn("Toggle sidebar").click();
      const overflow = await page.evaluate(async () => {
        const start = performance.now();
        let worst = 0;
        do {
          await new Promise((r) => requestAnimationFrame(r));
          const side = document.querySelector("aside").getBoundingClientRect();
          const main = document.querySelector("main").getBoundingClientRect();
          worst = Math.max(
            worst,
            Math.abs(side.right - main.left),
            document.documentElement.scrollWidth - innerWidth,
          );
        } while (performance.now() - start < 300);
        return worst;
      });
      assert.ok(
        overflow < 2,
        "Sidebar transition overflowed by " + overflow + "px",
      );
    }
  }
  await page.addStyleTag({
    content:
      "*{transition-duration:0s!important;animation-duration:0s!important}",
  });
  const sizes = baseline
    ? [[320], [768], [1024], [1024, true], [1440]]
    : [
        [320],
        [374],
        [375],
        [639],
        [640],
        [768],
        [1023],
        [1024],
        [1024, true],
        [1280],
        [1280, true],
        [1440],
        [1440, true],
        [1920],
      ];
  const matrix = baseline
    ? [[1, sizes]]
    : [
        [1, sizes],
        [1.25, [[800], [1280], [1280, true], [1440]]],
        [1.5, [[960], [1440], [1600], [1600, true]]],
        [2, [[640], [1280], [1440], [2048], [2048, true]]],
      ];
  let zoom = 1;
  if (dialogs) await auditDialogs({ page, check, shot, btn, settle, zoomer });
  for (const route of dialogs ? [] : routes) {
    if (login) {
      if (route !== "Sign in")
        await page
          .getByText(/Forgot password/i)
          .first()
          .click();
    } else {
      await page.evaluate((n) => {
        location.hash = n;
      }, route);
      await page
        .getByRole("heading", { level: 1, name: route, exact: true })
        .waitFor();
      await page
        .locator(
          ".content .panel,.content .empty,.content .gridAuto,.content .actions",
        )
        .first()
        .waitFor();
      await page.waitForTimeout(baseline ? 120 : 260);
    }
    for (const [factor, sizes] of matrix) {
      if (zoom !== factor) {
        await zoomer.evaluate(async (z) => {
          const [tab] = await chrome.tabs.query({ active: true });
          await chrome.tabs.setZoom(tab.id, z);
        }, factor);
        zoom = factor;
      }
      for (const [width, collapsed = false] of sizes) {
        await page.setViewportSize({ width, height: width <= 640 ? 740 : 920 });
        if (
          !login &&
          width / factor >= 1024 &&
          (await page
            .locator(".app")
            .evaluate((e) => e.classList.contains("narrow"))) !== collapsed
        )
          await btn("Toggle sidebar").click();
        await settle();
        if (!login && !baseline && width / factor >= 1024) {
          const navWidth = await page
            .locator("aside")
            .evaluate((el) => el.offsetWidth);
          if (navWidth < 100 !== collapsed)
            failed.push({ route, width, factor, collapsed, navWidth });
        }
        let size = width + (collapsed ? "c" : "");
        if (route === "Dashboard") await page.waitForTimeout(75);
        await check(route, size, zoom);
        if (
          zoom === 1 &&
          (width === 320 ||
            (width === 1440 && !collapsed) ||
            (route === "Dashboard" && collapsed))
        ) {
          await shot(route + "-" + size);
        }
      }
    }
    writeFileSync(output + "/log.json", JSON.stringify(log));
    console.log(route, log.length, failed.length);
  }
  if (!baseline && failed.length) process.exitCode = 1;
} finally {
  writeFileSync(output + "/log.json", JSON.stringify(log));
  writeFileSync(output + "/issues.json", JSON.stringify(failed, null, 2));
  console.log("checks", log.length, "issues", failed.length);
  await ctx.close();
  await server?.close();
}
