import assert from "node:assert/strict";
import { chromium } from "playwright";
import { preview } from "vite";
import { mkdirSync } from "node:fs";

const live = process.argv.includes("--public-demo");
const server = live
  ? null
  : await preview({
      mode: "hosted-demo",
      preview: { host: "127.0.0.1", port: 5411, strictPort: true },
    });
const url = live
  ? "https://noodle-house-one.vercel.app/"
  : "http://127.0.0.1:5411/";
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || "msedge",
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
const btn = (n) => page.getByRole("button", { name: n, exact: true }).first();
const dialog = page.getByRole("dialog");
const nav = async (n) => {
  await page.locator("nav a").filter({ hasText: n }).first().click();
  await page.getByRole("heading", { level: 1, name: n, exact: true }).waitFor();
};
const role = async (n) => {
  await btn("Switch demo role").click();
  await btn(n).click();
  await dialog.waitFor({ state: "detached" });
  await page.getByRole("heading", { level: 1 }).waitFor();
};
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("request", (r) => {
  if (
    r.url().startsWith("http") &&
    (new URL(r.url()).origin !== new URL(url).origin || r.method() !== "GET")
  )
    errors.push(r.method() + " " + new URL(r.url()).host);
});
mkdirSync("test-results", { recursive: true });
const shot = async (n) =>
  page.screenshot({
    path: "test-results/" + (live ? "live-" : "") + "leave-" + n + ".png",
  });
try {
  await page.goto(url);
  await page.getByText("Demo only.", { exact: true }).waitFor();
  await nav("Settings");
  await page.getByLabel("GCash", { exact: true }).waitFor();
  assert.equal(await page.getByText("Maya", { exact: true }).count(), 0);
  await nav("Point of Sale");
  await btn("Takeout").waitFor();
  assert.deepEqual(
    await page.locator(".cart .chips button").allTextContents(),
    ["Dine-in", "Takeout"],
  );
  await btn("Dine-in").click();
  await btn("Takeout").click();
  assert.doesNotMatch(await page.locator(".cart").innerText(), /delivery/i);
  await page.getByText("Pork Siomai Noodles", { exact: true }).first().click();
  if (!live) {
    // Simulate a cart saved by the previous demo in this isolated test tab.
    const checkout = page.getByRole("button", { name: /^Checkout/ }).first();
    const before = await checkout.innerText();
    await page.evaluate(() => {
      const key = Object.keys(sessionStorage).find((k) =>
        k.startsWith("cart-"),
      );
      const cart = JSON.parse(sessionStorage.getItem(key));
      cart.kind = "Delivery";
      cart.details = {
        name: "Jojo",
        note: "Less sauce",
        address: "Market",
        fee: 50,
      };
      sessionStorage.setItem(key, JSON.stringify(cart));
    });
    await page.reload();
    await page.getByText(/Choose Dine-in or Takeout/).waitFor();
    assert.ok(await checkout.isDisabled());
    assert.ok(await btn("Hold").isDisabled());
    assert.equal(await page.getByLabel("Customer name").inputValue(), "Jojo");
    assert.equal(
      await page.getByPlaceholder("Order instructions").inputValue(),
      "Less sauce",
    );
    await btn("Takeout").click();
    assert.equal(await checkout.innerText(), before);
  }
  await page
    .getByRole("button", { name: /^Checkout/ })
    .first()
    .click();
  const method = dialog.getByLabel("Method", { exact: true }).first();
  await method.waitFor();
  assert.deepEqual(
    await method.locator('option:not([value=""])').allTextContents(),
    ["Cash", "GCash"],
  );
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await role("Rina Ramos Staff");
  await nav("Leave Requests");
  await page.setViewportSize({ width: 390, height: 844 });
  await btn("Request leave").click();
  const start = dialog.getByLabel("Start date");
  const tomorrow = new Date(Date.parse(await start.inputValue()) + 86400000)
    .toISOString()
    .slice(0, 10);
  await start.fill(tomorrow);
  assert.equal(await dialog.getByLabel("End date").inputValue(), tomorrow);
  await dialog.getByLabel("Reason").fill("Family reunion");
  await shot("form");
  await btn("Submit request").click();
  await btn("Cancel request").waitFor();
  await shot("pending");
  await page.setViewportSize({ width: 1440, height: 960 });
  await role("Marco Reyes Manager");
  await page
    .locator("section")
    .filter({ hasText: "Pending leave requests" })
    .getByRole("button", { name: "View all" })
    .click();
  await btn("Review leave").click();
  assert.ok(await btn("Approve leave").isDisabled());
  await dialog.getByLabel(/Cover for/).selectOption({ label: "Ana Cruz" });
  await shot("review");
  await btn("Approve leave").click();
  await page.getByText(/Covered by Ana Cruz/).waitFor();
  await role("Rina Ramos Staff");
  await nav("Leave Requests");
  await page.reload();
  await page.getByText(/Covered by Ana Cruz/).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await shot("approved");
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
    false,
  );
  assert.deepEqual(errors, []);
  console.log(
    "Cash/GCash settings, mobile request, manager approval with cover, staff history after reload passed",
    url,
  );
} catch (e) {
  console.error((await page.locator("body").innerText()).slice(-740), errors);
  await shot("failure");
  throw e;
} finally {
  await browser.close();
  await server?.close();
}
