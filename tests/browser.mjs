import { chromium } from "playwright";
import { testShiftRequests } from "./shift-browser.mjs";
import { testTimeIn } from "./time-in-browser.mjs";
import { mkdirSync, readFileSync } from "node:fs";
import assert from "node:assert/strict";
mkdirSync("test-results", { recursive: true });
import { createServer, preview } from "vite";
process.env.NH_UI_TEST = "1";
const hosted = process.argv.includes("--hosted-demo");
const address = { host: "127.0.0.1", port: 5407, strictPort: true };
const server = hosted
  ? await preview({
      mode: "hosted-demo",
      preview: {
        ...address,
        headers: Object.fromEntries(
          JSON.parse(
            readFileSync("dist-demo/noodle-house-demo/vercel.json", "utf8"),
          ).headers[0].headers.map(({ key, value }) => [key, value]),
        ),
      },
    })
  : await createServer({ mode: "uitest", envFile: false, server: address });
if (!hosted) await server.listen();
const browser = await chromium.launch({
  args: ["--use-fake-device-for-media-stream"],
  channel: process.env.BROWSER_CHANNEL || "msedge",
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
page.setDefaultTimeout(hosted ? 30000 : 15000);
const errors = [];
if (hosted)
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (
      url.pathname === "/__example" ||
      (url.protocol.startsWith("http") && url.host !== "127.0.0.1:5407")
    )
      errors.push("Unexpected demo request to " + url.host);
  });
page.on("pageerror", (e) => {
  console.log(e.message);
  errors.push(e.message);
});
page.on("console", (m) => {
  if (m.type() === "error") console.log(m.text().slice(0, 300));
});
const shot = async (n) => {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(600);
  await page.screenshot({ path: "test-results/" + n + ".png" });
};
const btn = (name) => page.getByRole("button", { name, exact: true }).first();
const link = (name) => page.getByRole("link", { name, exact: true }).first();
const nav = async (name) => {
  await page.locator("nav a").filter({ hasText: name }).first().click();
  await page.getByRole("heading", { name, exact: true, level: 1 }).waitFor();
  await page
    .locator(".content .panel,.content .empty,.content .gridAuto")
    .first()
    .waitFor();
};
try {
  await page.goto("http://127.0.0.1:5407");
  await page.getByText("Sales overview", { exact: true }).waitFor();
  if (hosted) await page.getByText("Demo only.", { exact: true }).waitFor();
  assert.equal(await page.getByText("Sign in", { exact: true }).count(), 0);
  assert.equal(await btn("Sign out").count(), 0);
  assert.deepEqual(await page.locator(".stat > strong").allTextContents(), [
    "₱585.00",
    "8",
    "₱285.72",
    "₱40.00",
  ]);
  await shot("dashboard");
  await btn("New order").click();
  await page
    .getByText("Pork Siomai Noodles", { exact: true })
    .first()
    .waitFor();
  await shot("pos");
  const customer = page.getByRole("textbox", { name: "Customer name" });
  await btn("Dine-in").click();
  assert.equal(await page.getByLabel(/Table number|Guests/).count(), 0);
  await customer.fill("M");
  assert.equal(await page.getByRole("listbox").count(), 0);
  await customer.fill("Miguel Garcia");
  await customer.press("Enter");
  assert.equal(await customer.inputValue(), "Miguel Garcia");
  assert.equal(await page.getByRole("dialog").count(), 0);
  await shot("customer-name");
  await btn("Clear customer").click();
  assert.equal(await customer.inputValue(), "");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot("phone-pos");
  await customer.fill("R / 2");
  await customer.press("Enter");
  assert.equal(await customer.inputValue(), "R / 2");
  assert.equal(await page.getByRole("dialog").count(), 0);
  await btn("Clear customer").click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await btn("Toggle sidebar").click();
  await nav("Dashboard");
  await shot("phone");
  await page.setViewportSize({ width: 1440, height: 960 });
  for (const name of await page.locator("nav a span").allTextContents()) {
    await nav(name);
    await page.waitForTimeout(150);
    assert.ok(
      await page.evaluate(() => document.body.scrollWidth <= innerWidth + 1),
      "Overflow on " + name,
    );
  }
  console.log("Desktop navigation and viewport checks passed");
  const form = page.getByRole("dialog");
  await nav("Work Schedules");
  assert.equal(await page.locator(".teamSlot").count(), 3);
  await page
    .locator(".dayPlan")
    .getByText(/9:00 AM – 9:00 PM/)
    .waitFor();
  await shot("staff-calendar");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(250);
  assert.ok(
    await page.evaluate(() => document.body.scrollWidth <= innerWidth + 1),
    "Mobile calendar overflow",
  );
  await shot("staff-phone");
  await page.setViewportSize({ width: 1440, height: 960 });
  await btn("Next month").click();
  const nextDay = page.locator(".monthGrid button").nth(15);
  await nextDay.click();
  await btn("Assign team").click();
  assert.equal(await form.getByLabel("Start time").inputValue(), "09:00");
  assert.equal(await form.getByLabel("End time").inputValue(), "21:00");
  const chooseName = async (label, name) =>
    form
      .getByRole("combobox", { name: label, exact: true })
      .selectOption({ label: name });
  await chooseName("Staff member 1", "Ana Cruz");
  assert.equal(
    await form
      .getByLabel("Staff member 2")
      .locator("option")
      .filter({ hasText: "Ana Cruz" })
      .count(),
    0,
  );
  await chooseName("Staff member 2", "Luis Diaz");
  await btn("Add trainee").click();
  await chooseName("Trainee", "Nina Lim · Trainee");
  await chooseName("Trainer on duty", "Luis Diaz");
  await shot("staff-edit");
  await btn("Save schedule").click();
  await form.waitFor({ state: "detached" });
  await page.locator(".teamSlot").filter({ hasText: "Nina Lim" }).waitFor();
  await page
    .locator(".teamSlot")
    .filter({ hasText: "Luis Diaz" })
    .filter({ hasText: "All-around staff" })
    .getByRole("button", { name: "Record absence" })
    .click();
  await form.getByLabel("Reason").fill("Approved leave");
  await form.getByRole("button", { name: "Save" }).click();
  await page
    .getByText(/Reassign the trainee/)
    .first()
    .waitFor();
  await form.getByRole("button", { name: "Cancel" }).click();
  await btn("Edit team").click();
  await chooseName("Trainer on duty", "Ana Cruz");
  await form.getByLabel("Reason or notes").fill("Change trainer");
  await btn("Save schedule").click();
  await form.waitFor({ state: "detached" });
  await page
    .locator(".teamSlot")
    .filter({ hasText: "Training · Ana Cruz" })
    .waitFor();
  await page
    .locator(".teamSlot")
    .filter({ hasText: "Luis Diaz" })
    .getByRole("button", { name: "Record absence" })
    .click();
  await form.getByLabel("Reason").fill("Approved leave");
  await form.getByRole("button", { name: "Save" }).click();
  await form.waitFor({ state: "detached" });
  await btn("Edit team").click();
  await chooseName("Staff member 2", "Rina Ramos");
  await form.getByLabel("Reason or notes").fill("Cover for Luis");
  await btn("Save schedule").click();
  await form.waitFor({ state: "detached" });
  await btn("History").click();
  await page.getByText("Cover for Luis", { exact: true }).last().waitFor();
  await btn("Absences").click();
  await page.getByText("Approved leave", { exact: true }).first().waitFor();
  await btn("Today").click();
  await nav("Employees");
  await btn("Review training").click();
  await form.getByLabel("Progress (%)").fill("45");
  await form.getByLabel("Evaluation").fill("Good prep technique");
  await btn("Save").click();
  await form.waitFor({ state: "detached" });
  await page.getByText(/45% · Ana Cruz/).waitFor();
  await btn("Switch demo role").click();
  await btn("Nina Lim Trainee").click();
  await page
    .getByRole("heading", { name: "Attendance", exact: true })
    .waitFor();
  assert.equal(await page.locator("nav").getByText("Point of Sale").count(), 0);
  await testTimeIn(page, shot);
  await btn("Time out").click();
  await form.getByRole("button", { name: "Save" }).click();
  await form.waitFor({ state: "detached" });
  assert.ok(await btn("Time in").isDisabled());
  await nav("Work Schedules");
  assert.equal(await btn("Edit team").count(), 0);
  assert.equal(
    await page.locator("nav a").filter({ hasText: "Shift Requests" }).count(),
    0,
  );
  await btn("Switch demo role").click();
  await btn("Maria Santos Owner").click();
  await page.getByText("Sales overview", { exact: true }).waitFor();
  console.log(
    "Calendar, two-person selection, absence, substitution, trainer, review, restricted attendance passed",
  );
  await testShiftRequests(page, shot);
  await nav("Products");
  await btn("Add product").click();
  await form.getByLabel("Product name").fill("Test noodles");
  await form.getByLabel("Product code").fill("AUTOMATED");
  await form.getByLabel("Category").selectOption({ label: "Fried Noodles" });
  await form.getByLabel("Selling price").fill("65");
  await form.locator("input[type=file]").setInputFiles("public/dish-0.webp");
  await form.getByRole("img").waitFor();
  await form
    .getByRole("combobox", { name: "Ingredient" })
    .selectOption({ label: "Fresh Noodles" });
  await form.getByLabel("Quantity").fill("150");
  await btn("Save").click();
  await page.locator(".modal").waitFor({ state: "detached" });
  await page.getByText("Test noodles", { exact: true }).waitFor();
  await btn("Account").click();
  await btn("Ana Cruz Staff").click();
  await page.getByRole("heading", { name: "Daily Operations" }).waitFor();
  await nav("Point of Sale");
  await page.goto("http://127.0.0.1:5407/#Settings");
  assert.equal(await page.locator("nav").getByText("Settings").count(), 0);
  await nav("Point of Sale");
  await page.getByText("Test noodles", { exact: true }).first().click();
  await btn("Delivery").click();
  await customer.fill("Jojo Santos");
  await page.getByLabel("Contact").fill("09123456789");
  await page.getByLabel("Delivery address").fill("Market Street");
  await customer.fill("Jojo");
  assert.equal(
    await page.getByLabel("Delivery address").inputValue(),
    "Market Street",
  );
  assert.equal(await page.getByRole("listbox").count(), 0);
  await btn("Dine-in").click();
  await customer.fill("Lina");
  await customer.press("Enter");
  assert.equal(await page.getByRole("dialog").count(), 0);
  await btn("Increase").click();
  await btn("Customize").click();
  await form.getByLabel("Instructions").fill("No chili");
  await form.getByLabel("Line discount").fill("5");
  await btn("Done").click();
  await btn("Hold").click();
  await btn("Held (1)").click();
  await btn("Resume").click();
  assert.equal(await customer.inputValue(), "Lina");
  assert.equal(await page.getByLabel(/Table number|Guests/).count(), 0);
  await btn("Checkout ₱125.00").click();
  const method = form.getByLabel("Method", { exact: true }).first();
  const confirm = btn("Confirm payment");
  assert.deepEqual(
    await method.locator('option:not([value=""])').allTextContents(),
    ["Cash", "GCash"],
  );
  assert.equal(await btn("Open camera").count(), 0);
  await method.selectOption("Cash");
  await form.getByLabel("Apply to order").fill("75");
  await form.getByLabel("Cash received").fill("150");
  await form.getByText("₱75.00", { exact: true }).waitFor();
  await btn("Split payment").click();
  await form.getByLabel("Wallet reference").fill("TEST-REFERENCE");
  await form.getByLabel("Verified in wallet").check();
  assert.ok(await confirm.isDisabled());
  await shot("gcash-required");
  const preview = page.getByAltText("GCash proof preview");
  const origin = "http://127.0.0.1:5407";
  // Edge's simulated camera has no lens direction. Record the actual request
  // and let the simulated stream stand in for the requested lens.
  await page.evaluate(() => {
    const devices = navigator.mediaDevices;
    const open = devices.getUserMedia.bind(devices);
    window.lensRequests = [];
    devices.getUserMedia = async ({ video, audio }) => {
      const { facingMode, ...resolution } = video;
      window.lensRequests.push(facingMode);
      if (window.onlyFrontCamera && facingMode?.exact === "environment")
        throw new DOMException("No rear camera", "OverconstrainedError");
      return open({ video: resolution, audio });
    };
  });
  const requests = () => page.evaluate(() => window.lensRequests.splice(0));
  const rear = { exact: "environment" };
  await page.setViewportSize({ width: 390, height: 844 });
  await page.context().grantPermissions([], { origin });
  await btn("Open camera").click();
  await btn("Attach photo").waitFor();
  assert.deepEqual(await requests(), [rear]);
  assert.equal(
    await form.getByLabel("GCash proof file").getAttribute("capture"),
    "environment",
  );
  await form.getByLabel("GCash proof file").setInputFiles("public/dish-0.webp");
  await preview.waitFor();
  assert.ok(await confirm.isEnabled());
  await btn("Remove photo").click();
  assert.ok(await confirm.isDisabled());
  await page.context().grantPermissions(["camera"], { origin });
  await btn("Retry camera").click();
  await btn("Take photo").click();
  await preview.waitFor();
  assert.deepEqual(await requests(), [rear]);
  assert.ok(await confirm.isEnabled());
  await btn("Remove photo").click();
  assert.ok(await confirm.isDisabled());
  await page.setViewportSize({ width: 820, height: 1180 });
  await btn("Open camera").click();
  await btn("Take photo").click();
  await btn("Retake").click();
  assert.ok(await confirm.isDisabled());
  await btn("Take photo").click();
  await preview.waitFor();
  assert.deepEqual(await requests(), [rear, rear]);
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.evaluate(() => {
    window.onlyFrontCamera = true;
  });
  await btn("Retake").click();
  await btn("Take photo").click();
  await preview.waitFor();
  assert.deepEqual(await requests(), [rear, { ideal: "environment" }]);
  await page.evaluate(() => {
    delete navigator.mediaDevices.getUserMedia;
  });
  console.log(
    "Phone and tablet rear camera requests and webcam fallback passed",
  );
  await form.getByLabel("Verified in wallet").uncheck();
  assert.ok(await confirm.isDisabled());
  await form.getByLabel("Verified in wallet").check();
  await shot("gcash-camera");
  await btn("Confirm payment").click();
  await btn("Print receipt").waitFor();
  await form.getByText("Lina", { exact: true }).waitFor();
  await shot("receipt");
  await page.pdf({
    path: "test-results/receipt.pdf",
    width: "80mm",
    height: "200mm",
  });
  await form.getByRole("button", { name: "Close", exact: true }).click();
  assert.equal(await customer.inputValue(), "");
  await nav("Transactions");
  await page.getByRole("searchbox").fill("Lina");
  await btn("Details").click();
  await btn("View GCash proof").click();
  await page.getByAltText("Saved GCash proof").waitFor();
  await shot("gcash-saved");
  await form.getByRole("button", { name: "Close", exact: true }).click();
  await btn("Switch demo role").click();
  await btn("Leo Tan Staff").click();
  await page.getByRole("heading", { name: "Daily Operations" }).waitFor();
  await nav("Kitchen Display");
  const ticket = page.locator(".ticket").filter({ hasText: "Test noodles" });
  await ticket.getByText("No chili").waitFor();
  assert.match(await ticket.innerText(), /Dine-in/);
  assert.doesNotMatch(await ticket.innerText(), /Table|undefined|09123456789/);
  console.log(
    "Free text, dine-in, delivery, GCash proof, denied-camera attachment, simulated camera, retakes and retrieval passed",
  );
  // Recharts leaves an aria-hidden measurement span outside the app after
  // a dashboard visit. Check the entire application and any open dialogs.
  assert.doesNotMatch(
    (await page.locator('#root, [role="dialog"]').allInnerTexts()).join(" "),
    /₱/,
  );
  await shot("kitchen");
  for (const step of ["Start preparing", "Mark ready", "Mark completed"])
    await ticket.getByRole("button", { name: step }).click();
  await ticket.waitFor({ state: "detached" });
  await btn("Completed").click();
  await ticket.waitFor();
  await btn("Switch demo role").click();
  await btn("Marco Reyes Manager").click();
  await page.getByRole("heading", { name: "Dashboard" }).waitFor();
  await nav("Inventory");
  await page.getByRole("searchbox").fill("Fresh Noodles");
  await page.getByText("2700 g", { exact: true }).waitFor();
  console.log(
    "Product upload, cashier, holds, receipt PDF, restricted route, kitchen and stock passed",
  );
  await nav("Kitchen Display");
  for (const step of ["Start preparing", "Mark ready", "Mark completed"]) {
    const next = page.getByRole("button", { name: step, exact: true });
    for (let i = 0; i < 8 && (await next.count()); i++) {
      const old = await next.count();
      await next.first().click();
      await next.nth(old - 1).waitFor({ state: "detached" });
    }
  }
  await btn("Switch demo role").click();
  await btn("Ana Cruz Staff").click();
  await page.getByRole("heading", { name: "Daily Operations" }).waitFor();
  await nav("Cashier Shifts");
  const expected = await page
    .locator(".totals>div")
    .filter({ hasText: "Expected" })
    .locator("strong")
    .first()
    .innerText();
  await btn("Close my shift").click();
  await form
    .getByLabel("Actual cash count")
    .fill(expected.replace(/[^0-9.]/g, ""));
  await btn("Confirm closing").click();
  await btn("Open shift").waitFor();
  await btn("Switch demo role").click();
  await btn("Maria Santos Owner").click();
  await nav("Daily Sales Closing");
  for (const step of ["Start review", "Reconcile", "Finalize closing"]) {
    await btn(step).click();
    await form.getByRole("button", { name: "Confirm", exact: true }).click();
    await form.waitFor({ state: "detached" });
  }
  await btn("Reopen").waitFor();
  await page.reload();
  await btn("Reopen").waitFor();
  const download = page.waitForEvent("download");
  await btn("Export CSV").click();
  await (await download).saveAs("test-results/closing.csv");
  await page.pdf({
    path: "test-results/closing.pdf",
    format: "A4",
    printBackground: true,
  });
  await shot("closing");
  console.log(
    "Drawer close, Z reading, finalized snapshot, CSV and PDF passed",
  );
  assert.deepEqual(errors, []);
} catch (e) {
  console.error(
    e.message,
    (await page.locator("body").innerText()).slice(0, 1100),
  );
  await shot("failure");
  process.exitCode = 1;
} finally {
  await browser.close();
  await server.close();
}
