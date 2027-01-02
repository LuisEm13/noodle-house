import assert from "node:assert/strict";

// Run in an isolated context launched with --use-fake-device-for-media-stream.
export async function testTimeIn(page, shot) {
  const viewport = page.viewportSize();
  const btn = (name) => page.getByRole("button", { name, exact: true }).first();
  const form = page.getByRole("dialog");
  const origin = new URL(page.url()).origin;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => {
    const devices = navigator.mediaDevices;
    const open = devices.getUserMedia.bind(devices);
    window.selfieTracks = [];
    window.lenses = [];
    devices.getUserMedia = async ({ video, audio }) => {
      window.lenses.push(video.facingMode);
      const stream = await open({ video, audio });
      window.selfieTracks.push(...stream.getVideoTracks());
      return stream;
    };
  });
  await page.context().grantPermissions([], { origin });
  await btn("Time in").click();
  await btn("Retry camera").waitFor();
  const confirm = btn("Confirm time in");
  assert.ok(await confirm.isDisabled());
  assert.equal(await form.locator('input[type="file"]').count(), 0);
  await page.context().grantPermissions(["camera"], { origin });
  await btn("Retry camera").click();
  await btn("Take photo").click();
  await form.getByAltText("Time-in photo preview").waitFor();
  await btn("Cancel").click();
  await form.waitFor({ state: "detached" });
  assert.equal(await btn("Time out").count(), 0);
  await btn("Time in").click();
  await btn("Take photo").click();
  await btn("Retake").click();
  assert.ok(await confirm.isDisabled());
  await btn("Take photo").click();
  await form.getByAltText("Time-in photo preview").waitFor();
  await page.waitForFunction(() =>
    window.selfieTracks.every((t) => t.readyState === "ended"),
  );
  const lenses = await page.evaluate(() => window.lenses);
  assert.ok(lenses.length >= 4 && lenses.every((l) => l.ideal === "user"));
  await shot("time-in-review");
  await confirm.click();
  await btn("Time out").waitFor();
  await btn("View time-in photo").waitFor();
  await page.context().clearPermissions();
  await page.reload();
  await btn("View time-in photo").click();
  const image = form.getByAltText("Saved time-in photo");
  await image.waitFor();
  await image.evaluate((img) => img.decode());
  await shot("time-in-saved");
  await btn("Close").click();
  await page.setViewportSize(viewport);
  console.log(
    "Selfie denial, cancellation, front camera, retake, cleanup and saved photo after reload passed",
  );
}
