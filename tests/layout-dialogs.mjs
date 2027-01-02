import assert from "node:assert/strict";

export async function auditDialogs({ page, check, shot, btn, settle, zoomer }) {
  const form = page.getByRole("dialog");
  const viewport = (width, height) => page.setViewportSize({ width, height });
  const go = async (title) => {
    await page.evaluate((n) => (location.hash = n), title);
    await page
      .getByRole("heading", { name: title, level: 1, exact: true })
      .waitFor();
    await page.waitForTimeout(380);
  };
  await viewport(1280, 720);
  await btn("Toggle sidebar").click();
  await page.locator("nav a").first().hover();
  await page.getByRole("tooltip").waitFor({ timeout: 4000 });
  await shot("tooltip");
  await page.keyboard.press("Escape");
  await page.getByRole("tooltip").waitFor({ state: "hidden" });
  assert.ok(
    await page.evaluate(() =>
      [...document.querySelectorAll("nav a svg")].every((icon) => {
        const r = icon.getBoundingClientRect();
        return (
          Math.abs(
            r.left +
              r.width / 2 -
              document.querySelector("aside").offsetWidth / 2,
          ) < 2
        );
      }),
    ),
  );
  await viewport(320, 568);
  await btn("Toggle sidebar").click();
  await btn("Close navigation").waitFor();
  await settle();
  await shot("drawer");
  await check("Drawer", "320", 1);
  await page.locator("nav a").last().scrollIntoViewIfNeeded();
  await page.keyboard.press("Escape");
  await page.locator("aside").waitFor({ state: "hidden" });
  await viewport(1440, 900);
  await btn("Toggle sidebar").click();
  await settle();
  for (const [route, buttons] of [
    ["Dashboard", ["Account", "Notifications", "Today", "Gross sales"]],
    ["Products", ["Add product", "Edit", "History"]],
    ["Inventory", ["Add item", "Adjust stock"]],
    ["Suppliers", ["Add supplier"]],
    ["Customers", ["Add customer"]],
    ["Categories", ["Add category"]],
    ["Purchases", ["New purchase"]],
    ["Waste & Spoilage", ["Record waste"]],
    ["Capital Management", ["Record funds"]],
    ["Expenses", ["New expense"]],
    ["Employees", ["Add employee", "Review training", "History"]],
    ["Attendance", ["Time in", "Absence", "Add punch"]],
    [
      "Work Schedules",
      [
        "Edit team",
        "Swap shifts",
        "Emergency reassignment",
        "Mark unavailable",
      ],
    ],
    ["Orders", ["Details"]],
    ["Point of Sale", ["Checkout", "Customize"]],
  ]) {
    await go(route);
    if (route === "Point of Sale")
      await page
        .getByText("Pork Siomai Noodles", { exact: true })
        .first()
        .click();
    for (const label of buttons) {
      const button =
        label === "Gross sales"
          ? page.locator(".stat").first()
          : label === "Checkout"
            ? page.getByRole("button", { name: /^Checkout/ }).first()
            : btn(label);
      await button.waitFor({ timeout: 7000 });
      await button.click({ timeout: 5000 });
      await form.waitFor({ timeout: 4500 });
      if (label === "Checkout")
        await form
          .getByLabel("Method", { exact: true })
          .first()
          .selectOption("GCash");
      const name = route + " " + label;
      for (const [width, height, factor] of [
        [1440, 900, 1],
        [320, 568, 1],
        [768, 850, 1],
        [640, 800, 2],
      ]) {
        await viewport(width, height);
        if (factor !== 1)
          await zoomer.evaluate(async (z) => {
            const [t] = await chrome.tabs.query({ active: true });
            await chrome.tabs.setZoom(t.id, z);
          }, factor);
        await settle();
        await check(name, String(width), factor);
        if (width === 320) await shot(name);
        const bad = await form.evaluate((e) =>
          [...e.querySelectorAll("input,textarea,select,button")].some((el) => {
            const a = el.getBoundingClientRect(),
              b = e.getBoundingClientRect();
            return (
              a.width > 0 &&
              !el.closest(".scroller") &&
              (a.left < b.left || a.right > b.right + 1)
            );
          }),
        );
        assert.equal(bad, false, name + " has an inaccessible field");
        if (factor !== 1)
          await zoomer.evaluate(async () => {
            const [t] = await chrome.tabs.query({ active: true });
            await chrome.tabs.setZoom(t.id, 1);
          });
      }
      await page.keyboard.press("Escape");
      await form.waitFor({ state: "detached", timeout: 4500 });
      await viewport(1440, 900);
      console.log("Checked", name);
    }
  }
  await go("Dashboard");
  for (const w of [1440, 1024, 768, 390, 320]) {
    await viewport(w, 820);
    await page.evaluate(() => {
      for (const e of document.querySelectorAll(
        ".staffPerson strong,.todayTeam>small,.dishRow strong",
      ))
        e.textContent = "VeryLongNameWithoutBreaks".repeat(3);
      for (const e of document.querySelectorAll(
        ".stat strong,.totals strong,.donut strong,.dishRow b",
      ))
        e.textContent = "PHP 1,234,567.89";
      const profile = document.querySelector(".profile > span+span");
      if (profile)
        profile.firstChild.nodeValue = "VeryLongProfileName".repeat(3);
    });
    await settle();
    await check("Long names and amounts", String(w), 1);
    if (w === 320) await shot("long");
  }
}
