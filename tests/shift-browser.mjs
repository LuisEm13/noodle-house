import assert from "node:assert/strict";

// Use only demo data. All roster changes below are on future shifts.
export async function testShiftRequests(page, shot) {
  const btn = (name) => page.getByRole("button", { name, exact: true }).first();
  const form = page.getByRole("dialog");
  const choose = (label, value) =>
    form.getByLabel(label, { exact: true }).selectOption(value);
  const settled = () => form.waitFor({ state: "detached" });
  const switchTo = async (name) => {
    await btn("Account").click();
    await btn(name).click();
    await settled();
    await page.getByRole("heading", { level: 1 }).waitFor();
  };
  const nav = async (name) => {
    await page.locator("nav a").filter({ hasText: name }).first().click();
    await page.getByRole("heading", { name, exact: true, level: 1 }).waitFor();
  };
  await switchTo("Ana Cruz Staff");
  await nav("Work Schedules");
  const today = await page
    .locator(".monthGrid .isToday")
    .getAttribute("aria-label");
  const date = (i) =>
    new Date(Date.parse(today) + 86400000 * i).toISOString().slice(0, 10);
  await nav("Shift Requests");
  const start = async (kind, i) => {
    await btn("Request shift change").click();
    await choose("Request type", { label: kind });
    await choose("Affected date", date(i));
    await choose("Current shift", { index: 1 });
    assert.equal(
      await form
        .getByLabel("Current shift")
        .locator("option:checked")
        .innerText(),
      "9:00 AM – 9:00 PM",
    );
  };
  const submit = async (reason) => {
    await form.getByLabel("Reason").fill(reason);
    await btn("Submit request").click();
    await settled();
    await page.locator(".shiftRequest").filter({ hasText: reason }).waitFor();
  };
  await start("Shift Replacement", 2);
  await choose("Proposed shift · cover", { index: 1 });
  await submit("Need cover");
  await btn("Cancel request").click();
  await btn("Confirm").click();
  await settled();
  await page
    .locator(".shiftRequest .tag")
    .filter({ hasText: "Cancelled" })
    .first()
    .waitFor();
  await start("Shift Swap", 2);
  await choose("Proposed shift", date(1));
  await choose("Swap partner", { label: "Luis Diaz" });
  assert.equal(
    await form.getByLabel("Swap partner").locator("option").count(),
    2,
  );
  assert.ok(await btn("Submit request").isDisabled());
  await page.setViewportSize({ width: 390, height: 844 });
  await form.getByLabel("Reason").fill("School event");
  await shot("shift-request-phone");
  await submit("School event");
  assert.ok(
    await page.evaluate(() => document.body.scrollWidth <= innerWidth + 1),
  );
  await shot("shift-inbox-phone");
  await page.setViewportSize({ width: 1440, height: 960 });
  await start("Schedule Change", 4);
  await choose("Proposed shift", date(5));
  assert.equal(await form.getByLabel("Swap partner").count(), 0);
  await submit("Medical appointment");
  assert.equal(await btn("Review request").count(), 0);
  await switchTo("Marco Reyes Manager");
  await page.getByRole("heading", { name: "Pending shift requests" }).waitFor();
  const requests = page.locator(".shiftRequest");
  assert.equal(await requests.count(), 2);
  await shot("shift-manager");
  const viewDay = async (i) => {
    if (!(await btn(date(i)).count())) await btn("Next month").click();
    await btn(date(i)).click();
  };
  const assigned = async (names) => {
    const who = page.locator(".dayPlan .staffPerson strong");
    for (const name of names) await who.filter({ hasText: name }).waitFor();
    assert.equal(await who.count(), 2);
  };
  await nav("Work Schedules");
  await viewDay(2);
  await assigned(["Ana Cruz", "Rina Ramos"]);
  await nav("Dashboard");
  const review = async (text) =>
    requests
      .filter({ hasText: text })
      .getByRole("button", { name: "Review request" })
      .click();
  await review("School event");
  await btn("Approve").click();
  await settled();
  await review("Medical appointment");
  assert.ok(await btn("Approve").isDisabled());
  await choose("Cover original shift", { label: "Rina Ramos" });
  await choose("Relieve on new shift", { label: "Luis Diaz" });
  await shot("shift-review");
  await btn("Approve").click();
  await settled();
  await page.getByText("No requests awaiting review.").waitFor();
  await nav("Work Schedules");
  await viewDay(2);
  await assigned(["Luis Diaz", "Rina Ramos"]);
  await viewDay(5);
  await assigned(["Ana Cruz", "Rina Ramos"]);
  await switchTo("Luis Diaz Staff");
  await btn("Notifications").click();
  await form.getByText("Shift Swap · Approved", { exact: true }).click();
  await settled();
  await requests.filter({ hasText: "Shift Swap" }).waitFor();
  assert.equal(
    await page.getByText("School event", { exact: true }).count(),
    0,
  );
  await btn("Notifications").click();
  assert.equal(await form.getByText("Shift Swap · Approved").count(), 0);
  await form.getByRole("button", { name: "Close" }).click();
  await switchTo("Ana Cruz Staff");
  await btn("Notifications").click();
  await form.getByText("Shift Swap · Approved", { exact: true }).click();
  await settled();
  await start("Shift Swap", 6);
  await choose("Proposed shift", date(3));
  await choose("Swap partner", { label: "Leo Tan" });
  await submit("Second swap");
  await switchTo("Maria Santos Owner");
  await review("Second swap");
  assert.ok(await btn("Reject").isDisabled());
  await form.getByLabel(/Decision note/).fill("Trainer is required");
  await btn("Reject").click();
  await settled();
  await nav("Work Schedules");
  await viewDay(6);
  await assigned(["Ana Cruz", "Rina Ramos"]);
  await btn("Emergency reassignment").click();
  await choose("Replace employee", { label: "Rina Ramos" });
  await choose("Available cover", { label: "Luis Diaz" });
  await form.getByLabel("Emergency reason").fill("Emergency cover");
  await btn("Reassign now").click();
  await settled();
  await assigned(["Ana Cruz", "Luis Diaz"]);
  for (const user of ["Leo Tan Staff", "Ana Cruz Staff"]) {
    await switchTo(user);
    await btn("Notifications").click();
    await form.getByText("Shift Swap · Rejected", { exact: true }).click();
    await settled();
    await requests.filter({ hasText: "Rejected" }).waitFor();
  }
  await switchTo("Maria Santos Owner");
  await nav("Shift Requests");
  await page.reload();
  await requests.filter({ hasText: "Emergency cover" }).waitFor();
  assert.equal(await requests.count(), 5);
  await shot("shift-history");
  await nav("Dashboard");
  console.log(
    "Shift request, cancellation, partnerless coverage, swap decisions, both inboxes and emergency cover passed",
  );
}
